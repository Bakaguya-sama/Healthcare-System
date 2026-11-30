import { createConnection, type Connection, Types } from 'mongoose';
import { AuthService } from '../src/modules/authentication/application/services/auth.service';
import { AuthEvent, AuthEventSchema, AuthEventType } from '../src/modules/authentication/domain/entities/auth-event.schema';
import { AuthSession, AuthSessionSchema } from '../src/modules/authentication/domain/entities/auth-session.schema';
import { OutboxEvent, OutboxEventSchema } from '../src/infrastructure/outbox/entities/outbox-event.entity';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { MongooseAuthSessionAccessAdapter } from '../src/modules/authentication/infrastructure/adapters/mongoose-auth-session-access.adapter';
import { UserDevice, UserDeviceSchema } from '../src/modules/notifications/infrastructure/mongoose/schemas/user-device.schema';
import { MongooseDeviceTokenRepository } from '../src/modules/notifications/infrastructure/mongoose/repositories/mongoose-device-token.repository';
import { JwtService } from '@nestjs/jwt';
import { createHash } from 'node:crypto';

jest.setTimeout(60_000);
const baseUri = process.env.TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/healthcare_e4_auth?replicaSet=rs0&directConnection=true';

describe('auth session revocation outbox integration', () => {
  let connection: Connection;
  let sessions: any;
  let events: any;
  let outboxEvents: any;
  const userId = new Types.ObjectId();

  beforeAll(async () => {
    const uri = new URL(baseUri);
    uri.pathname = `/healthcare_e4_auth_${new Types.ObjectId().toHexString()}`;
    connection = await createConnection(uri.toString(), { serverSelectionTimeoutMS: 5_000 }).asPromise();
    sessions = connection.model(AuthSession.name, AuthSessionSchema);
    events = connection.model(AuthEvent.name, AuthEventSchema);
    outboxEvents = connection.model(OutboxEvent.name, OutboxEventSchema);
    await Promise.all([sessions.init(), events.init(), outboxEvents.init()]);
  });

  beforeEach(async () => {
    await Promise.all([sessions.deleteMany({}), events.deleteMany({}), outboxEvents.deleteMany({})]);
  });

  afterAll(async () => {
    await connection?.dropDatabase();
    await connection?.close();
  });

  async function createService(outbox: OutboxService | { enqueue: jest.Mock }) {
    const service = Object.create(AuthService.prototype) as AuthService;
    const target = service as unknown as Record<string, unknown>;
    target.sessions = sessions;
    target.events = events;
    target.outbox = outbox;
    target.connection = connection;
    return service;
  }

  async function createSession() {
    const now = new Date();
    return sessions.create({
      userId,
      familyId: `family-${new Types.ObjectId()}`,
      refreshTokenHash: `synthetic-hash-${new Types.ObjectId()}`,
      expiresAt: new Date(now.getTime() + 60_000),
      issuedAt: now,
      lastActiveAt: now,
      revokedAt: null,
    });
  }

  it('commits revocation, audit event and durable event together', async () => {
    const authSession = await createSession();
    const service = await createService(new OutboxService(outboxEvents));

    await service.revokeCurrentSession(String(userId), String(authSession._id));

    const stored = await sessions.findById(authSession._id).lean();
    const audit = await events.findOne({ eventType: AuthEventType.LOGOUT }).lean();
    const outbox = await outboxEvents.findOne({ eventType: 'auth.session.revoked.v1' }).lean();
    expect(stored.revokedAt).toBeInstanceOf(Date);
    expect(audit).toBeTruthy();
    expect(outbox.payload).toEqual({ userId: String(userId), sessionId: String(authSession._id) });
  });

  it('rolls back the session state if publishing the revocation event cannot be persisted', async () => {
    const authSession = await createSession();
    const service = await createService({ enqueue: jest.fn().mockRejectedValue(new Error('synthetic failure')) });

    await expect(service.revokeCurrentSession(String(userId), String(authSession._id))).rejects.toThrow('synthetic failure');

    const stored = await sessions.findById(authSession._id).lean();
    expect(stored.revokedAt).toBeNull();
    expect(await events.countDocuments({ userId })).toBe(0);
  });

  it('revokes all active sessions in the same family but leaves another family active', async () => {
    const first = await createSession();
    const sameFamily = await sessions.create({ userId, familyId: first.familyId, refreshTokenHash: `synthetic-${new Types.ObjectId()}`, expiresAt: new Date(Date.now() + 60_000), revokedAt: null });
    const other = await createSession();
    const service = await createService(new OutboxService(outboxEvents));
    await service.revokeCurrentSession(String(userId), String(first._id));
    expect((await sessions.findById(sameFamily._id).lean()).revokedAt).toBeInstanceOf(Date);
    expect((await sessions.findById(other._id).lean()).revokedAt).toBeNull();
    expect(await outboxEvents.countDocuments({ eventType: 'auth.session.revoked.v1' })).toBe(2);
  });

  it('rotates refresh atomically and accepts logout using the pre-rotation session', async () => {
    const jwt = new JwtService({ secret: 'synthetic-refresh-test-secret-at-least-32' });
    const sid = new Types.ObjectId();
    const refresh = jwt.sign({ sub: String(userId), jti: String(sid) });
    await sessions.create({ _id: sid, userId, familyId: 'atomic-family', refreshTokenHash: createHash('sha256').update(refresh).digest('hex'), expiresAt: new Date(Date.now() + 60_000), revokedAt: null });
    const saved = await sessions.findOne({ _id: sid, userId }).select('+refreshTokenHash');
    expect(saved.refreshTokenHash).toBe(createHash('sha256').update(refresh).digest('hex'));
    expect(saved.revokedAt).toBeNull();
    expect(saved.expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(jwt.verify(refresh)).toMatchObject({ sub: String(userId), jti: String(sid) });
    const service = await createService(new OutboxService(outboxEvents));
    const target = service as unknown as Record<string, unknown>;
    target.jwt = jwt;
    target.users = { findById: jest.fn().mockResolvedValue({ _id: userId, role: 'patient', accountStatus: 'active', email: 'synthetic@example.invalid', fullName: 'Synthetic' }) };
    const rotated = await service.refreshToken(refresh);
    expect(rotated.accessToken).toBeTruthy();
    const newSid = jwt.verify(rotated.accessToken).sid as string;
    expect(await new MongooseAuthSessionAccessAdapter(sessions).getActiveFamily(String(userId), newSid)).toBe('atomic-family');
    expect(await sessions.countDocuments({ userId, familyId: 'atomic-family', revokedAt: null })).toBe(1);
    await service.revokeCurrentSession(String(userId), String(sid));
    expect(await sessions.countDocuments({ userId, familyId: 'atomic-family', revokedAt: null })).toBe(0);
  });

  it('keeps a device bound across refresh rotation and deactivates only the revoked family', async () => {
    const previousKey = process.env.PUSH_TOKEN_ENCRYPTION_KEY;
    process.env.PUSH_TOKEN_ENCRYPTION_KEY = 'ab'.repeat(32);
    try {
      const first = await createSession();
      const other = await createSession();
      const access = new MongooseAuthSessionAccessAdapter(sessions);
      const model = connection.models[UserDevice.name] ?? connection.model(UserDevice.name, UserDeviceSchema);
      await model.init();
      const devices = new MongooseDeviceTokenRepository(model as never);
      const family = await access.getActiveFamily(String(userId), String(first._id));
      expect(family).toBe(first.familyId);
      await devices.register({ userId: String(userId), token: `synthetic-auth-token-${new Types.ObjectId()}`, platform: 'web', sessionFamilyId: family! });
      await sessions.updateOne({ _id: first._id }, { $set: { revokedAt: new Date(), revokeReason: 'rotated' } });
      const successor = await sessions.create({ userId, familyId: first.familyId, refreshTokenHash: 'successor-hash', expiresAt: new Date(Date.now() + 60_000), revokedAt: null });
      expect(await access.isActiveFamily(String(userId), first.familyId)).toBe(true);
      const service = await createService(new OutboxService(outboxEvents));
      // Logout can arrive with an access token issued before refresh rotation.
      await service.revokeCurrentSession(String(userId), String(first._id));
      expect(await access.isActiveFamily(String(userId), first.familyId)).toBe(false);
      expect(await access.isActiveFamily(String(userId), other.familyId)).toBe(true);
      expect(await access.getActiveFamily(String(userId), String(successor._id))).toBeNull();
    } finally {
      if (previousKey === undefined) delete process.env.PUSH_TOKEN_ENCRYPTION_KEY;
      else process.env.PUSH_TOKEN_ENCRYPTION_KEY = previousKey;
    }
  });
});
