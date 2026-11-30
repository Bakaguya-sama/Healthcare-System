import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import { PassportModule } from '@nestjs/passport';
import { createConnection, type Connection, Types } from 'mongoose';
import request from 'supertest';
import { User, UserSchema } from '../src/modules/users/domain/entities/users/user.schema';
import { UsersService } from '../src/modules/users/public-api';
import { AuthSession, AuthSessionSchema } from '../src/modules/authentication/domain/entities/auth-session.schema';
import { AUTH_SESSION_ACCESS } from '../src/modules/authentication/public-api';
import { MongooseAuthSessionAccessAdapter } from '../src/modules/authentication/infrastructure/adapters/mongoose-auth-session-access.adapter';
import { JwtStrategy } from '../src/modules/authentication/infrastructure/strategies/jwt.strategy';
import { UserDevice, UserDeviceSchema } from '../src/modules/notifications/infrastructure/mongoose/schemas/user-device.schema';
import { MongooseDeviceTokenRepository } from '../src/modules/notifications/infrastructure/mongoose/repositories/mongoose-device-token.repository';
import { DEVICE_TOKEN_REPOSITORY } from '../src/modules/notifications/application/ports/device-token.repository';
import { DeviceTokenService } from '../src/modules/notifications/application/services/device-token.service';
import { DeviceTokensController } from '../src/modules/notifications/presentation/controllers/device-tokens.controller';

jest.setTimeout(60_000);
describe('device session HTTP integration', () => {
  let app: any;
  let connection: Connection;
  let jwt: JwtService;
  const oldKey = process.env.PUSH_TOKEN_ENCRYPTION_KEY;
  const secret = 'synthetic-device-session-test-secret';
  const userId = new Types.ObjectId();
  const sessionId = new Types.ObjectId();
  beforeAll(async () => {
    process.env.PUSH_TOKEN_ENCRYPTION_KEY = 'ab'.repeat(32);
    const uri = new URL(process.env.TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/?replicaSet=rs0&directConnection=true');
    uri.pathname = `/healthcare_e4_device_http_${new Types.ObjectId()}`;
    connection = await createConnection(uri.toString()).asPromise();
    await connection.collection('users').insertOne({ _id: userId, role: 'patient', accountStatus: 'active' });
    await connection.collection('auth_sessions').insertOne({ _id: sessionId, userId, familyId: 'synthetic-family', refreshTokenHash: 'synthetic', expiresAt: new Date(Date.now() + 60_000), revokedAt: null });
    const moduleRef = await Test.createTestingModule({
      imports: [MongooseModule.forRoot(uri.toString()), MongooseModule.forFeature([
        { name: User.name, schema: UserSchema }, { name: UserDevice.name, schema: UserDeviceSchema }, { name: AuthSession.name, schema: AuthSessionSchema },
      ]), PassportModule.register({ defaultStrategy: 'jwt' }), JwtModule.register({ secret })],
      controllers: [DeviceTokensController],
      providers: [DeviceTokenService, MongooseDeviceTokenRepository, MongooseAuthSessionAccessAdapter, JwtStrategy,
        { provide: DEVICE_TOKEN_REPOSITORY, useExisting: MongooseDeviceTokenRepository },
        { provide: AUTH_SESSION_ACCESS, useExisting: MongooseAuthSessionAccessAdapter },
        { provide: UsersService, useValue: { isActiveNotificationRecipient: jest.fn().mockResolvedValue(true) } },
        { provide: ConfigService, useValue: { getOrThrow: () => secret } },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    jwt = app.get(JwtService);
  });
  afterAll(async () => {
    await app?.close();
    await connection?.dropDatabase();
    await connection?.close();
    if (oldKey === undefined) delete process.env.PUSH_TOKEN_ENCRYPTION_KEY; else process.env.PUSH_TOKEN_ENCRYPTION_KEY = oldKey;
  });
  it('requires an active session, rejects stale delete version and blocks registration after revoke', async () => {
    const token = await jwt.signAsync({ sub: String(userId), sid: String(sessionId), role: 'patient' });
    const body = { token: 'synthetic-device-token-123456789', platform: 'web' };
    const first = await request(app.getHttpServer()).post('/notifications/devices').set('Authorization', `Bearer ${token}`).send(body).expect(201);
    const second = await request(app.getHttpServer()).post('/notifications/devices').set('Authorization', `Bearer ${token}`).send(body).expect(201);
    await request(app.getHttpServer()).delete(`/notifications/devices/${first.body.data.id}`).set('Authorization', `Bearer ${token}`).set('X-Device-Version', first.body.data.version).expect(400);
    await connection.collection('auth_sessions').updateOne({ _id: sessionId }, { $set: { revokedAt: new Date() } });
    await request(app.getHttpServer()).post('/notifications/devices').set('Authorization', `Bearer ${token}`).send(body).expect(403);
    expect(second.body.data.version).not.toBe(first.body.data.version);
  });
});
