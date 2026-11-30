import { createConnection, Types, type Connection } from 'mongoose';
import { migrateDatabase } from '../src/database/migrations/run-migrations';
import { verifyDatabase } from '../src/database/verify-database';
import {
  OutboxEvent,
  OutboxEventSchema,
  type OutboxEventDocument,
} from '../src/infrastructure/outbox/entities/outbox-event.entity';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { MongooseCallInvitationsRepository } from '../src/modules/consultations/infrastructure/mongoose/repositories/mongoose-call-invitations.repository';
import type { CallInvitation } from '../src/modules/consultations/application/ports/call-invitations.port';
import { CallInvitationRecord, CallInvitationSchema, type CallInvitationDocument } from '../src/modules/consultations/infrastructure/mongoose/schemas/call-invitation.schema';
import { AuditLog, AuditLogSchema, type AuditLogDocument } from '../src/modules/platform-audit/public-api';

jest.setTimeout(60_000);

describe('RTC-02 Mongo invitations', () => {
  let db: Connection;
  let store: MongooseCallInvitationsRepository;

  beforeAll(async () => {
    db = await createConnection(
      'mongodb://127.0.0.1:27018/?replicaSet=rs0&directConnection=true',
      {
        dbName: 'rtc02_test_' + new Types.ObjectId().toHexString(),
        serverSelectionTimeoutMS: 5000,
        autoIndex: false,
      },
    ).asPromise();
    const migration = await migrateDatabase(db.db!);
    expect(migration.applied).toContain('202611301200-rtc-call-invitations');
    expect((await migrateDatabase(db.db!)).applied).toEqual([]);
    expect((await verifyDatabase(db.db!)).currentVersion).toBe(202611301200);
    const events = db.model<OutboxEventDocument>(
      OutboxEvent.name,
      OutboxEventSchema,
    );
    await events.init();
    const invitations = db.model<CallInvitationDocument>(CallInvitationRecord.name, CallInvitationSchema);
    const audits = db.model<AuditLogDocument>(AuditLog.name, AuditLogSchema);
    store = new MongooseCallInvitationsRepository(db, invitations, audits, new OutboxService(events));
  });

  afterAll(async () => {
    await db?.dropDatabase();
    await db?.close();
  });

  function invitation(
    expiresAt = new Date(Date.now() + 30_000),
  ): CallInvitation {
    const now = new Date();
    const id = () => new Types.ObjectId().toHexString();
    return {
      id: id(),
      consultationId: id(),
      callerId: id(),
      calleeId: id(),
      callerFamily: 'caller-family',
      mode: 'video',
      status: 'ringing',
      version: 1,
      createdAt: now,
      updatedAt: now,
      expiresAt,
    };
  }

  it('replays the same request and prevents simultaneous invitations for the consultation', async () => {
    const call = invitation();
    const other = { ...call, id: new Types.ObjectId().toHexString() };
    const result = await Promise.all([
      store.create(call, 'same-key'),
      store.create(other, 'same-key'),
    ]);
    expect(result[0].id).toBe(result[1].id);
    await expect(store.create(other, 'different-key')).rejects.toThrow(
      'CALL_ALREADY_ACTIVE',
    );
    await expect(
      store.create({ ...other, mode: 'audio' }, 'same-key'),
    ).rejects.toThrow('CALL_IDEMPOTENCY_CONFLICT');
    expect(
      await db
        .db!.collection('auditlogs')
        .countDocuments({ entityId: new Types.ObjectId(result[0].id) }),
    ).toBe(1);
  });

  it('lets only one competing accept or cancel change the state', async () => {
    const call = await store.create(invitation(), 'race-key');
    const results = await Promise.all([
      store.transition(call, 'accepted', call.calleeId, 'family-one'),
      store.transition(call, 'accepted', call.calleeId, 'family-two'),
      store.transition(call, 'cancelled', call.callerId),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await store.find(call.id))?.version).toBe(2);
  });

  it('uses the Mongo clock to reject acceptance of an expired invitation', async () => {
    const call = await store.create(
      invitation(new Date(Date.now() - 1000)),
      'expired-key',
    );
    await expect(
      store.transition(call, 'accepted', call.calleeId, 'callee-family'),
    ).resolves.toBeNull();
    await expect(
      store.transition(call, 'expired', 'system'),
    ).resolves.toMatchObject({ status: 'expired' });
    expect(await store.active(call.consultationId)).toBeNull();
  });
});
