import { UsersService } from '../src/modules/users/application/services/users.service';
import {
  User,
  UserSchema,
} from '../src/modules/users/domain/entities/users/user.schema';
import { randomUUID } from 'node:crypto';
import { createConnection, Types } from 'mongoose';
import { UserRole } from '../src/core/domain/user.enums';
import {
  OutboxEvent,
  OutboxEventSchema,
} from '../src/infrastructure/outbox/entities/outbox-event.entity';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { AiMessageOrchestrationService } from '../src/modules/ai-advisory/application/conversations/ai-message-orchestration.service';
import { AiSafetyService } from '../src/modules/ai-advisory/application/conversations/ai-safety.service';
import { AiDocumentsService } from '../src/modules/ai-advisory/application/knowledge-base/documents/ai-documents.service';
import {
  AiConversation,
  AiConversationSchema,
} from '../src/modules/ai-advisory/domain/conversations/ai-conversation.entity';
import {
  AiConversationMessage,
  AiConversationMessageSchema,
} from '../src/modules/ai-advisory/domain/conversations/ai-conversation-message.entity';
import {
  AiDocument,
  AiDocumentSchema,
} from '../src/modules/ai-advisory/domain/knowledge-base/documents/ai-document.entity';
import {
  AiDocumentChunk,
  AiDocumentChunkSchema,
} from '../src/modules/ai-advisory/domain/knowledge-base/chunks/ai-document-chunk.entity';
import { AtlasVectorStoreService } from '../src/modules/ai-advisory/infrastructure/retrieval/atlas-vector-store.service';
import { AiQuotaService } from '../src/modules/billing/application/services/ai-quota.service';
import {
  AiQuotaReservation,
  AiQuotaReservationSchema,
  AiUsageDaily,
  AiUsageDailySchema,
} from '../src/modules/billing/domain/entities/ai-usage.entity';
import { CareSummaryService } from '../src/modules/chronic-care/application/services/care-summary.service';
import {
  CareSummary,
  CareSummarySchema,
} from '../src/modules/chronic-care/domain/entities/care-summary.entity';
import {
  AuditLog,
  AuditLogSchema,
} from '../src/modules/platform-audit/public-api';

describe('Merge review transactions (MongoDB replica set)', () => {
  const dbName = 'hc_merge_review_' + randomUUID().replaceAll('-', '');
  const db = createConnection(
    process.env.TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/?replicaSet=rs0',
    { dbName, serverSelectionTimeoutMS: 5_000 },
  );
  const conversations = db.model(AiConversation.name, AiConversationSchema);
  const messages = db.model(
    AiConversationMessage.name,
    AiConversationMessageSchema,
  );
  const documents = db.model(AiDocument.name, AiDocumentSchema);
  const chunks = db.model(AiDocumentChunk.name, AiDocumentChunkSchema);
  const events = db.model(OutboxEvent.name, OutboxEventSchema);
  const audits = db.model(AuditLog.name, AuditLogSchema);
  const usage = db.model(AiUsageDaily.name, AiUsageDailySchema);
  const reservations = db.model(
    AiQuotaReservation.name,
    AiQuotaReservationSchema,
  );
  const summaries = db.model(CareSummary.name, CareSummarySchema);
  const users = db.model(User.name, UserSchema);
  const outbox = new OutboxService(events as never);
  const vectors = new AtlasVectorStoreService(chunks as never, {} as never);
  const actor = new Types.ObjectId();
  const documentService = new AiDocumentsService(
    documents as never,
    chunks as never,
    {} as never,
    { replaceChunks: vectors.upsertDocumentChunks.bind(vectors) } as never,
    outbox,
    {
      findById: () => ({
        select: () => ({
          lean: () => ({
            exec: async () => ({
              role: 'admin',
              adminProfile: { adminRole: 'super_admin' },
            }),
          }),
        }),
      }),
    } as never,
    audits as never,
  );

  beforeAll(async () => {
    await db.asPromise();
    await Promise.all(Object.values(db.models).map((model) => model.init()));
  }, 20_000);

  afterAll(async () => {
    if (db.readyState === 1 && db.name === dbName) await db.dropDatabase();
    await db.close();
  });

  async function createDocument() {
    return documents.create({
      title: 'Synthetic document',
      fileUrl: 'https://example.test/fixture.pdf',
      fileType: 'pdf',
      publicId: 'synthetic',
      contentHash: 'synthetic-hash',
      uploadedBy: actor,
      ingestionVersion: 1,
      status: 'error',
      reviewStatus: 'approved',
    });
  }

  it('rolls back a retry on enqueue failure and permits only one concurrent retry', async () => {
    const doc = await createDocument();
    const id = String(doc._id);
    const enqueue = jest
      .spyOn(outbox, 'enqueue')
      .mockRejectedValueOnce(new Error('synthetic enqueue failure'));
    try {
      await expect(
        documentService.ragIngesting(id, String(actor)),
      ).rejects.toThrow('synthetic enqueue failure');
    } finally {
      enqueue.mockRestore();
    }
    expect(await documents.findById(id).lean()).toMatchObject({
      status: 'error',
      ingestionVersion: 1,
    });
    expect(await events.countDocuments({ aggregateId: doc._id })).toBe(0);
    expect(await audits.countDocuments({ entityId: doc._id })).toBe(0);

    const results = await Promise.allSettled([
      documentService.ragIngesting(id, String(actor)),
      documentService.ragIngesting(id, String(actor)),
    ]);
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(
      1,
    );
    expect(await events.countDocuments({ aggregateId: doc._id })).toBe(1);
    expect(await audits.countDocuments({ entityId: doc._id })).toBe(1);
    expect(await documentService.beginIngestion(id, 1)).toBeNull();
    expect(await documentService.beginIngestion(id, 2)).toMatchObject({
      status: 'processing',
    });
    expect(await documentService.beginIngestion(id, 2)).toMatchObject({
      status: 'processing',
    });
  });

  it('publishes chunks atomically and blocks completion after archive', async () => {
    const doc = await createDocument();
    const id = String(doc._id);
    await documentService.ragIngesting(id, String(actor));
    await documentService.beginIngestion(id, 2);
    const prepared = {
      documentId: id,
      documentVersion: 1,
      contentHash: 'synthetic-hash',
      language: 'vi',
      scope: 'general',
      chunks: [{ chunkIndex: 0, content: 'Synthetic text', metadata: {} }],
      vectors: [[1, 0]],
    };
    const update = jest
      .spyOn(chunks, 'updateMany')
      .mockRejectedValueOnce(new Error('synthetic finalize failure'));
    try {
      await expect(
        documentService.completeIngestion(prepared, 2),
      ).rejects.toThrow('synthetic finalize failure');
    } finally {
      update.mockRestore();
    }
    expect(await chunks.countDocuments({ documentId: doc._id })).toBe(0);
    expect(await documents.findById(id).lean()).toMatchObject({
      status: 'processing',
    });
    await expect(
      Promise.all([
        documentService.completeIngestion(prepared, 2),
        documentService.completeIngestion(prepared, 2),
      ]),
    ).resolves.toEqual(expect.arrayContaining([true, false]));
    expect(await chunks.countDocuments({ documentId: doc._id })).toBe(1);
    expect(await documents.findById(id).lean()).toMatchObject({
      status: 'ready_for_activation',
    });
    await documentService.archiveDocument(id, String(actor));
    expect(await documentService.completeIngestion(prepared, 2)).toBe(false);
    expect(await chunks.findOne({ documentId: doc._id }).lean()).toMatchObject({
      isActive: false,
    });
  });

  it('permits one concurrent doctor document update from a legacy empty list', async () => {
    const doctorId = new Types.ObjectId();
    await users.collection.insertOne({
      _id: doctorId,
      role: 'doctor',
      doctorProfile: {},
    });
    let releaseUploads!: () => void;
    const bothUploaded = new Promise<void>((resolve) => {
      releaseUploads = resolve;
    });
    let uploads = 0;
    const storage = {
      uploadFile: async () => {
        const id = ++uploads;
        if (id === 2) releaseUploads();
        await bothUploaded;
        return {
          secureUrl: `https://example.test/${id}.pdf`,
          publicId: `upload-${id}`,
        };
      },
      deleteFile: jest.fn(),
    };
    const svc = new UsersService(
      users as never,
      storage as never,
      {
        invalidateDoctorDirectory: async () => undefined,
      } as never,
    );
    const file = {
      originalname: 'synthetic.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('pdf'),
      size: 3,
    } as Express.Multer.File;
    const results = await Promise.allSettled([
      svc.update(String(doctorId), {}, [file]),
      svc.update(String(doctorId), {}, [file]),
    ]);
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(
      1,
    );
    const saved = await users.findById(doctorId).lean();
    expect(saved?.doctorProfile?.verificationDocuments).toHaveLength(1);
    const winningUrl = saved?.doctorProfile?.verificationDocuments?.[0];
    expect(storage.deleteFile).toHaveBeenCalledTimes(1);
    expect(storage.deleteFile).toHaveBeenCalledWith(
      winningUrl?.endsWith('1.pdf') ? 'upload-2' : 'upload-1',
      'document',
      true,
    );
  });

  it('commits chat and quota together and rolls back both when settlement fails', async () => {
    const user = new Types.ObjectId();
    const conversation = await conversations.create({
      userId: user,
      topic: 'Synthetic topic',
    });
    const quota = new AiQuotaService(
      usage as never,
      reservations as never,
      audits as never,
      db,
      {
        getEffectiveSubscription: async () => ({
          _id: new Types.ObjectId(),
          planSnapshot: {
            aiQuotaPeriod: 'day',
            aiRequestLimit: 10,
            aiTokenLimit: 10_000,
          },
        }),
      } as never,
    );
    const quotaRequest = {
      userId: String(user),
      idempotencyKey: 'synthetic',
      estimatedInputTokens: 10,
      maxOutputTokens: 20,
    };
    const reservation = await quota.reserve(quotaRequest);
    expect(await quota.reserve(quotaRequest)).toMatchObject({
      replayed: true,
      status: 'reserved',
    });
    const service = new AiMessageOrchestrationService(
      conversations as never,
      messages as never,
      { get: () => undefined } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      undefined,
      new AiSafetyService(),
    );
    const call = (settle: Parameters<typeof service.sendMessage>[4]) =>
      service.sendMessage(
        String(user),
        String(conversation._id),
        { message: 'chest pain' },
        [],
        settle,
      );
    await expect(
      call(async (tokens, session) => {
        await quota.commit(
          { ...tokens, reservationId: reservation.reservationId },
          session,
        );
        throw new Error('synthetic settlement failure');
      }),
    ).rejects.toThrow('synthetic settlement failure');
    expect(
      await messages.countDocuments({ conversationId: conversation._id }),
    ).toBe(0);
    expect(await conversations.findById(conversation._id).lean()).toMatchObject(
      { messageCount: 0 },
    );
    expect(await usage.findOne({ userId: user }).lean()).toMatchObject({
      chatRequestCount: 0,
      reservedRequestCount: 1,
    });
    await call((tokens, session) =>
      quota.commit(
        { ...tokens, reservationId: reservation.reservationId },
        session,
      ),
    );
    expect(
      await messages.countDocuments({ conversationId: conversation._id }),
    ).toBe(2);
    expect(await usage.findOne({ userId: user }).lean()).toMatchObject({
      chatRequestCount: 1,
      reservedRequestCount: 0,
    });
    expect(await quota.reserve(quotaRequest)).toMatchObject({
      replayed: true,
      status: 'committed',
    });
  });

  it('preserves language under concurrent Care Summary writes', async () => {
    const reportId = String(new Types.ObjectId());
    const report = {
      patientCareProgramId: new Types.ObjectId(),
      patientId: actor,
      careRuleId: new Types.ObjectId(),
      summaryInput: {
        facts: { missingData: [] },
        provenance: { inputHash: 'synthetic' },
      },
    };
    let calls = 0;
    const service = new CareSummaryService(
      summaries as never,
      { get: async () => report } as never,
      {
        generate: async ({ language }) => {
          calls++;
          return {
            overview: language === 'en' ? 'English overview' : 'Tong quan',
            disclaimer: 'Informational only.',
            observations: [],
            missingData: [],
            alertsToMention: [],
            questionsForDoctor: [],
          };
        },
      },
    );
    const user = { id: String(actor), role: UserRole.PATIENT };
    const [vi, en] = await Promise.all([
      service.generate(user, reportId, 'patient', { language: 'vi' }),
      service.generate(user, reportId, 'patient', { language: 'en' }),
    ]);
    expect(vi.uniqueKey).toContain(':vi:');
    expect(en.uniqueKey).toContain(':en:');
    expect(new Set([vi.summaryVersion, en.summaryVersion])).toEqual(
      new Set([1, 2]),
    );
    expect(calls).toBe(2);
  });
});
