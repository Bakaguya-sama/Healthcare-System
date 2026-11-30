import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import { PassportModule } from '@nestjs/passport';
import { createConnection, type Connection, Types } from 'mongoose';
import request from 'supertest';
import { User, UserSchema } from '../src/modules/users/domain/entities/users/user.schema';
import { Notification, NotificationSchema } from '../src/modules/notifications/domain/entities/notification.entity';
import { NotificationsController } from '../src/modules/notifications/presentation/controllers/notifications.controller';
import { NotificationsService } from '../src/modules/notifications/application/services/notifications.service';
import { NOTIFICATION_INBOX_REPOSITORY } from '../src/modules/notifications/application/ports/notification-inbox.repository';
import { MongooseNotificationInboxRepository } from '../src/modules/notifications/infrastructure/mongoose/repositories/mongoose-notification-inbox.repository';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { JwtStrategy } from '../src/modules/authentication/infrastructure/strategies/jwt.strategy';
import { AccountStatus, UserRole } from '../src/core/domain/user.enums';

jest.setTimeout(60_000);
const secret = 'e4-notification-owner-test-secret-long-enough';
const baseUri = process.env.TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/healthcare_e4_notification_owner?replicaSet=rs0&directConnection=true';

describe('notification inbox ownership HTTP integration', () => {
  let app: any;
  let seedConnection: Connection;
  let jwt: JwtService;
  const ownerId = new Types.ObjectId();
  const otherUserId = new Types.ObjectId();
  const notificationId = new Types.ObjectId();

  beforeAll(async () => {
    const uri = new URL(baseUri);
    uri.pathname = `/healthcare_e4_notification_owner_${new Types.ObjectId().toHexString()}`;
    seedConnection = await createConnection(uri.toString(), { serverSelectionTimeoutMS: 5_000 }).asPromise();
    await seedConnection.collection('users').insertMany([
      { _id: ownerId, role: UserRole.PATIENT, accountStatus: AccountStatus.ACTIVE },
      { _id: otherUserId, role: UserRole.PATIENT, accountStatus: AccountStatus.ACTIVE },
    ]);
    await seedConnection.collection('notifications').insertOne({
      _id: notificationId,
      userId: ownerId,
      severity: 'info',
      category: 'system',
      title: 'Synthetic test notification',
      message: 'Safe synthetic content',
      delivery: { push: { status: 'accepted', acceptedDeviceIds: ['internal-device-id'] } },
      uniqueKey: `e4-owner-test:${notificationId}`,
      isRead: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const moduleRef = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(uri.toString()),
        MongooseModule.forFeature([
          { name: User.name, schema: UserSchema },
          { name: Notification.name, schema: NotificationSchema },
        ]),
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({ secret }),
      ],
      controllers: [NotificationsController],
      providers: [
        NotificationsService,
        MongooseNotificationInboxRepository,
        { provide: NOTIFICATION_INBOX_REPOSITORY, useExisting: MongooseNotificationInboxRepository },
        { provide: OutboxService, useValue: { enqueue: jest.fn() } },
        { provide: ConfigService, useValue: { getOrThrow: () => secret } },
        JwtStrategy,
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    jwt = app.get(JwtService);
  });

  afterAll(async () => {
    await app?.close();
    await seedConnection?.dropDatabase();
    await seedConnection?.close();
  });

  async function token(sub: Types.ObjectId) {
    return jwt.signAsync({ sub: String(sub), role: UserRole.PATIENT });
  }

  it('keeps list, detail, read, and delete owner-scoped and does not expose arbitrary notification creation', async () => {
    const ownerToken = await token(ownerId);
    const otherToken = await token(otherUserId);

    const ownerList = await request(app.getHttpServer())
      .get('/notifications')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(ownerList.body.data.notifications).toHaveLength(1);
    expect(ownerList.body.data.notifications[0]._id).toBe(String(notificationId));
    expect(ownerList.body.data.notifications[0].delivery.push.acceptedDeviceIds).toBeUndefined();

    const otherList = await request(app.getHttpServer())
      .get('/notifications')
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(200);
    expect(otherList.body.data.notifications).toEqual([]);

    await request(app.getHttpServer())
      .get(`/notifications/${notificationId}`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(404);
    await request(app.getHttpServer())
      .patch(`/notifications/${notificationId}`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ read: true })
      .expect(404);
    await request(app.getHttpServer())
      .delete(`/notifications/${notificationId}`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(404);
    await request(app.getHttpServer())
      .post('/notifications')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ userId: String(otherUserId), title: 'arbitrary', message: 'arbitrary' })
      .expect(404);
  });
});
