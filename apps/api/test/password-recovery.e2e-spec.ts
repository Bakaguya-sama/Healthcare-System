import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AuthService } from '../src/modules/authentication/application/services/auth.service';
import { GoogleMobileOAuthService } from '../src/modules/authentication/application/services/google-mobile-oauth.service';
import { AuthController } from '../src/modules/authentication/presentation/controllers/auth.controller';

describe('Public password recovery (HTTP)', () => {
  let app: INestApplication<App>;
  const issue = jest.fn();
  const enqueue = jest.fn();
  const localEmail = 'local@example.test';
  const accounts = new Map([
    [
      localEmail,
      {
        _id: new Types.ObjectId(),
        email: localEmail,
        passwordHash: 'test-hash',
      },
    ],
    [
      'google@example.test',
      { _id: new Types.ObjectId(), email: 'google@example.test' },
    ],
  ]);

  beforeAll(async () => {
    const config = new ConfigService();
    const auth = new AuthService(
      {
        findOne: ({ email }: { email: string }) => ({
          select: async () => accounts.get(email),
        }),
      } as never,
      {} as never,
      { create: async () => undefined } as never,
      {} as never,
      {} as never,
      {} as never,
      { enqueue } as never,
      {} as never,
      config,
      { issue } as never,
    );
    const module = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: auth },
        { provide: ConfigService, useValue: config },
        { provide: GoogleMobileOAuthService, useValue: {} },
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe());
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('returns the same status and body for local, Google-only and unknown emails', async () => {
    const payloads = await Promise.all(
      [localEmail, 'google@example.test', 'unknown@example.test'].map((email) =>
        request(app.getHttpServer())
          .post('/auth/password-recovery')
          .send({ email })
          .expect(201),
      ),
    );
    expect(payloads.map(({ body }) => body)).toEqual(
      Array(3).fill({
        message: 'If the account is eligible, a recovery email has been queued',
      }),
    );
    expect(issue).toHaveBeenCalledTimes(1);
    expect(issue).toHaveBeenCalledWith(localEmail, 'password_reset');
    expect(enqueue).toHaveBeenCalledTimes(1);
  });
});
