import { createConnection, type Connection, Types } from 'mongoose';
import { OutboxEvent, OutboxEventSchema } from '../src/infrastructure/outbox/entities/outbox-event.entity';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { AuditLog, AuditLogSchema } from '../src/modules/platform-audit/domain/entities/audit-log.entity';
import { Notification, NotificationSchema } from '../src/modules/notifications/domain/entities/notification.entity';
import { NotificationCampaign, NotificationCampaignSchema } from '../src/modules/notifications/infrastructure/mongoose/schemas/notification-campaign.schema';
import { MongooseNotificationCampaignRepository } from '../src/modules/notifications/infrastructure/mongoose/repositories/mongoose-notification-campaign.repository';
import type { CampaignCommand } from '../src/modules/notifications/application/ports/notification-campaign.repository';
import { User, UserSchema } from '../src/modules/users/domain/entities/users/user.schema';
import { UsersService } from '../src/modules/users/application/services/users.service';
import { NotificationCampaignsService } from '../src/modules/notifications/application/services/notification-campaigns.service';

jest.setTimeout(60_000);
const baseUri = process.env.TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/healthcare_e4_campaign?replicaSet=rs0&directConnection=true';

describe('notification campaign MongoDB integration', () => {
  let connection: Connection;
  let repository: MongooseNotificationCampaignRepository;
  let campaigns: any;
  let notifications: any;
  let events: any;
  let audits: any;
  let usersModel: any;
  let usersService: UsersService;
  const actorId = new Types.ObjectId().toString();

  beforeAll(async () => {
    const uri = new URL(baseUri);
    uri.pathname = `/healthcare_e4_campaign_${new Types.ObjectId().toHexString()}`;
    connection = await createConnection(uri.toString(), { serverSelectionTimeoutMS: 5_000 }).asPromise();
    campaigns = connection.model(NotificationCampaign.name, NotificationCampaignSchema);
    notifications = connection.model(Notification.name, NotificationSchema);
    events = connection.model(OutboxEvent.name, OutboxEventSchema);
    audits = connection.model(AuditLog.name, AuditLogSchema);
    usersModel = connection.model(User.name, UserSchema);
    await Promise.all([campaigns.init(), notifications.init(), events.init(), audits.init()]);
    repository = new MongooseNotificationCampaignRepository(campaigns, notifications, audits, events, new OutboxService(events), connection);
    usersService = new UsersService(usersModel, {} as never, {} as never);
  });

  afterAll(async () => {
    await connection?.dropDatabase();
    await connection?.close();
  });

  function command(operation: CampaignCommand['operation'], key: string, requestHash = `hash-${key}`): CampaignCommand {
    return { actorId, operation, idempotencyKey: key, requestHash };
  }

  it('replays concurrent create with the same key and rejects a different payload', async () => {
    const input = {
      ...command('create', 'campaign-create-01'), title: 'Synthetic notice', message: 'In-app message',
      severity: 'info', targetType: 'all' as const, targetFilter: {}, pushEnabled: false,
    };
    const [first, second] = await Promise.all([repository.createDraft(input), repository.createDraft(input)]);
    expect(String(first._id)).toBe(String(second._id));
    expect(await campaigns.countDocuments({})).toBe(1);
    expect(await audits.countDocuments({ action: 'campaign_create' })).toBe(1);
    await expect(repository.createDraft({ ...input, requestHash: 'different-hash' })).rejects.toThrow('IDEMPOTENCY_KEY_REUSED');
  });

  it('replays a committed schedule after its time passes while rejecting a new late command', async () => {
    const draft = await repository.createDraft({
      ...command('create', 'schedule-replay-create'), title: 'Schedule replay', message: 'Synthetic',
      severity: 'info', targetType: 'all', targetFilter: {}, pushEnabled: false,
    });
    const time = Date.now();
    const input = { ...command('schedule', 'schedule-replay'), campaignId: String(draft._id), expectedRevision: 1, scheduledAt: new Date(time + 120_000) };
    await repository.schedule(input);
    const clock = jest.spyOn(Date, 'now').mockReturnValue(time + 180_000);
    try {
      expect(String((await repository.schedule(input))._id)).toBe(String(draft._id));
      await expect(repository.schedule({ ...input, idempotencyKey: 'new-schedule-key' })).rejects.toThrow('CAMPAIGN_SCHEDULE_TOO_SOON');
      await expect(repository.schedule({ ...input, requestHash: 'different' })).rejects.toThrow('IDEMPOTENCY_KEY_REUSED');
    } finally { clock.mockRestore(); }
  });

  it('commits each batch with inbox, outbox, progress and cursor as one transaction', async () => {
    const draft = await repository.createDraft({
      ...command('create', 'campaign-create-02'), title: 'Batch notice', message: 'Synthetic',
      severity: 'warning', targetType: 'all', targetFilter: {}, pushEnabled: true,
    });
    await repository.schedule({ ...command('schedule', 'campaign-schedule-02'), campaignId: String(draft._id), expectedRevision: 1, scheduledAt: new Date(Date.now() + 120_000) });
    const campaign = await repository.get(String(draft._id));
    await repository.start(String(draft._id), new Date(Date.now() + 121_000), { createdAt: new Date(), userId: new Types.ObjectId().toString() });
    const recipientId = new Types.ObjectId().toString();
    const input = { campaignId: String(draft._id), recipients: [{ id: recipientId, createdAt: new Date() }], nextCursor: { createdAt: new Date(), userId: recipientId }, hasMore: false, now: new Date() };
    const results = await Promise.allSettled([repository.commitBatch(input), repository.commitBatch(input)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const fresh = await repository.get(String(draft._id));
    expect(fresh).toMatchObject({ status: 'completed', totalRecipients: 1, stats: { processed: 1 } });
    expect(await notifications.countDocuments({ uniqueKey: `campaign:${draft._id}:user:${recipientId}` })).toBe(1);
    expect(await events.countDocuments({ eventType: 'notification.created' })).toBe(1);
    expect(await events.countDocuments({ eventType: 'notification.push.requested.v1' })).toBe(1);
    expect(await audits.countDocuments({ action: 'campaign_completed' })).toBe(1);
    expect(campaign?.status).toBe('scheduled');
  });

  it('rolls back inbox and checkpoint if outbox persistence fails', async () => {
    const draft = await repository.createDraft({
      ...command('create', 'campaign-create-03'), title: 'Rollback notice', message: 'Synthetic',
      severity: 'info', targetType: 'all', targetFilter: {}, pushEnabled: false,
    });
    await repository.schedule({ ...command('schedule', 'campaign-schedule-03'), campaignId: String(draft._id), expectedRevision: 1, scheduledAt: new Date(Date.now() + 120_000) });
    await repository.start(String(draft._id), new Date(Date.now() + 121_000), null);
    const failingRepository = new MongooseNotificationCampaignRepository(
      campaigns, notifications, audits, events,
      { enqueue: jest.fn().mockRejectedValue(new Error('synthetic outbox failure')) } as never,
      connection,
    );
    const recipientId = new Types.ObjectId().toString();
    await expect(failingRepository.commitBatch({
      campaignId: String(draft._id), recipients: [{ id: recipientId, createdAt: new Date() }], hasMore: false, now: new Date(),
    })).rejects.toThrow('synthetic outbox failure');
    expect(await notifications.countDocuments({ uniqueKey: `campaign:${draft._id}:user:${recipientId}` })).toBe(0);
    expect(await campaigns.findById(draft._id).lean()).toMatchObject({ status: 'processing', totalRecipients: 0, stats: { processed: 0 } });
  });

  it('scans a stable audience boundary and excludes ineligible accounts', async () => {
    const boundary = new Date('2026-11-27T10:00:00.000Z');
    const sameCreatedAt = new Date('2026-11-27T09:00:00.000Z');
    const patientId = new Types.ObjectId('690000000000000000000001');
    const doctorId = new Types.ObjectId('690000000000000000000002');
    await usersModel.collection.insertMany([
      { _id: patientId, role: 'patient', accountStatus: 'active', createdAt: sameCreatedAt, updatedAt: sameCreatedAt },
      { _id: doctorId, role: 'doctor', accountStatus: 'active', doctorProfile: { verificationStatus: 'approved' }, createdAt: sameCreatedAt, updatedAt: sameCreatedAt },
      { _id: new Types.ObjectId(), role: 'patient', accountStatus: 'active', createdAt: boundary, updatedAt: boundary },
      { _id: new Types.ObjectId(), role: 'admin', accountStatus: 'active', createdAt: sameCreatedAt, updatedAt: sameCreatedAt },
      { _id: new Types.ObjectId(), role: 'patient', accountStatus: 'banned', createdAt: sameCreatedAt, updatedAt: sameCreatedAt },
      { _id: new Types.ObjectId(), role: 'doctor', accountStatus: 'active', doctorProfile: { verificationStatus: 'pending' }, createdAt: sameCreatedAt, updatedAt: sameCreatedAt },
      { _id: new Types.ObjectId(), role: 'patient', accountStatus: 'active', createdAt: new Date(boundary.getTime() + 1), updatedAt: new Date(boundary.getTime() + 1) },
    ]);

    const upperBoundResult = await usersService.getNotificationAudienceUpperBound(boundary);
    if (!upperBoundResult) throw new Error('Expected synthetic audience boundary');
    const upperBound = upperBoundResult;
    expect(upperBound).toEqual({ createdAt: sameCreatedAt, userId: String(doctorId) });
    const firstPage = await usersService.findNotificationAudiencePage({ targetType: 'all', upperBound, limit: 1 });
    const secondPage = await usersService.findNotificationAudiencePage({ targetType: 'all', upperBound, after: { createdAt: firstPage[0].createdAt, userId: firstPage[0].id }, limit: 1 });
    expect(firstPage.map((user) => user.id)).toEqual([String(patientId)]);
    expect(secondPage.map((user) => user.id)).toEqual([String(doctorId)]);
    expect(await usersModel.countDocuments({ role: 'admin' })).toBe(1);
  });

  it('runs a due campaign from its persisted audience boundary and resumes without duplicate inbox or counters', async () => {
    const patientId = new Types.ObjectId();
    const createdAt = new Date(Date.now() - 60_000);
    await usersModel.collection.insertOne({
      _id: patientId,
      role: 'patient',
      accountStatus: 'active',
      createdAt,
      updatedAt: createdAt,
    });
    const draft = await repository.createDraft({
      ...command('create', 'campaign-worker-create'),
      title: 'Worker notice', message: 'Synthetic audience message',
      severity: 'info', targetType: 'individual', targetFilter: { userIds: [String(patientId)] }, pushEnabled: false,
    });
    await repository.schedule({
      ...command('schedule', 'campaign-worker-schedule'),
      campaignId: String(draft._id), expectedRevision: 1,
      scheduledAt: new Date(Date.now() + 120_000),
    });
    await campaigns.updateOne({ _id: draft._id }, { $set: { scheduledAt: new Date(Date.now() - 1_000) } });
    const worker = new NotificationCampaignsService(
      repository,
      usersService,
      { get: () => true } as never,
    );

    await worker.processDueBatch();
    await worker.processDueBatch();

    const completed = await repository.get(String(draft._id));
    expect(completed).toMatchObject({ status: 'completed', totalRecipients: 1, stats: { processed: 1, failed: 0 } });
    expect(await notifications.countDocuments({ uniqueKey: `campaign:${draft._id}:user:${patientId}` })).toBe(1);
    const createdNotification = await notifications.findOne({ uniqueKey: `campaign:${draft._id}:user:${patientId}` }).lean();
    expect(createdNotification).not.toBeNull();
    expect(await events.countDocuments({ eventType: 'notification.created', aggregateId: createdNotification?._id })).toBe(1);
  });
});
