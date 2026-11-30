import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import { PassportModule } from '@nestjs/passport';
import { createConnection, type Connection, Types } from 'mongoose';
import request from 'supertest';
import { AdminRolesGuard } from '../src/core/guards/admin-roles.guard';
import { RolesGuard } from '../src/core/guards/roles.guard';
import { NotificationCampaignsController } from '../src/modules/notifications/presentation/controllers/notification-campaigns.controller';
import { NotificationCampaignsService } from '../src/modules/notifications/application/services/notification-campaigns.service';
import { User, UserSchema } from '../src/modules/users/domain/entities/users/user.schema';
import { JwtStrategy } from '../src/modules/authentication/infrastructure/strategies/jwt.strategy';
import { AccountStatus, AdminRole, UserRole } from '../src/core/domain/user.enums';

jest.setTimeout(60_000);
const secret = 'e4-authorization-test-secret-that-is-long-enough';
const baseUri = process.env.TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/healthcare_e4_campaign_auth?replicaSet=rs0&directConnection=true';

describe('notification campaign authorization HTTP integration', () => {
  let app: any;
  let seedConnection: Connection;
  let jwt: JwtService;
  const ids = {
    superAdmin: new Types.ObjectId(),
    aiManager: new Types.ObjectId(),
    patient: new Types.ObjectId(),
  };
  const list = jest.fn().mockResolvedValue({ statusCode: 200, message: 'Campaigns retrieved', data: [] });

  beforeAll(async () => {
    const uri = new URL(baseUri);
    uri.pathname = `/healthcare_e4_campaign_auth_${new Types.ObjectId().toHexString()}`;
    seedConnection = await createConnection(uri.toString(), { serverSelectionTimeoutMS: 5_000 }).asPromise();
    await seedConnection.collection('users').insertMany([
      { _id: ids.superAdmin, role: UserRole.ADMIN, accountStatus: AccountStatus.ACTIVE, adminProfile: { adminRole: AdminRole.SUPER_ADMIN } },
      { _id: ids.aiManager, role: UserRole.ADMIN, accountStatus: AccountStatus.ACTIVE, adminProfile: { adminRole: AdminRole.AI_MANAGER } },
      { _id: ids.patient, role: UserRole.PATIENT, accountStatus: AccountStatus.ACTIVE },
    ]);

    const moduleRef = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(uri.toString()),
        MongooseModule.forFeature([{ name: User.name, schema: UserSchema }]),
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({ secret }),
      ],
      controllers: [NotificationCampaignsController],
      providers: [
        AdminRolesGuard,
        RolesGuard,
        { provide: NotificationCampaignsService, useValue: { list } },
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
    return jwt.signAsync({ sub: String(sub), role: sub.equals(ids.patient) ? UserRole.PATIENT : UserRole.ADMIN });
  }

  it('allows only a canonical super_admin to read campaign administration', async () => {
    const adminResponse = await request(app.getHttpServer())
      .get('/admin/notification-campaigns')
      .set('Authorization', `Bearer ${await token(ids.superAdmin)}`)
      .expect(200);
    expect(adminResponse.body.data).toEqual([]);

    await request(app.getHttpServer())
      .get('/admin/notification-campaigns')
      .set('Authorization', `Bearer ${await token(ids.aiManager)}`)
      .expect(403);

    await request(app.getHttpServer())
      .get('/admin/notification-campaigns')
      .set('Authorization', `Bearer ${await token(ids.patient)}`)
      .expect(403);

    expect(list).toHaveBeenCalledTimes(1);
  });
});
