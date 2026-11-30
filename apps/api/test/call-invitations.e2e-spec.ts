import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import request from 'supertest';
import { JwtAuthGuard } from '../src/core/guards/jwt-auth.guard';
import { AUTH_SESSION_ACCESS } from '../src/modules/authentication/public-api';
import {
  CALL_INVITATIONS,
  type CallInvitation,
} from '../src/modules/consultations/application/ports/call-invitations.port';
import { CallInvitationsService } from '../src/modules/consultations/application/services/consultations/call-invitations.service';
import { ConsultationCallService } from '../src/modules/consultations/application/services/consultations/consultation-call.service';
import { CallInvitationsController } from '../src/modules/consultations/presentation/controllers/consultations/call-invitations.controller';
import { ConsultationsGateway } from '../src/modules/consultations/presentation/gateways/consultations/consultations.gateway';
import { ConsultationHeartbeatService } from '../src/modules/consultations/application/services/consultations/consultation-heartbeat.service';
import { CONSULTATION_CALL_SIGNALING } from '../src/modules/consultations/application/ports/consultation-call-signaling.port';
import { UsersService } from '../src/modules/users/public-api';

describe('RTC-02 HTTP contract', () => {
  let app: INestApplication;
  const id = () => new Types.ObjectId().toHexString();
  const callerId = id(),
    calleeId = id(),
    consultationId = id(),
    callId = id();
  let record: CallInvitation;
  const sessions = { getActiveFamily: jest.fn(), isActiveFamily: jest.fn() };
  const ready = new Set<string>();
  const secret = 'synthetic-call-e2e-jwt';

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [JwtModule.register({ secret })],
      controllers: [CallInvitationsController],
      providers: [
        CallInvitationsService,
        ConsultationsGateway,
        { provide: ConsultationHeartbeatService, useValue: {} },
        {
          provide: CONSULTATION_CALL_SIGNALING,
          useValue: {
            setSignalHandler: jest.fn(),
            setSessionRevocationHandler: jest.fn(),
            allowSignal: async () => true,
            claim: async () => true,
            heartbeat: async () => true,
            isPresent: async () => true,
            release: async () => true,
            publish: async () => undefined,
            markReady: async (_lease: string, user: string) => {
              ready.add(user);
              return true;
            },
            isReady: async (_lease: string, user: string) => ready.has(user),
          },
        },
        { provide: ConfigService, useValue: { get: () => true } },
        { provide: AUTH_SESSION_ACCESS, useValue: sessions },
        {
          provide: UsersService,
          useValue: {
            isActiveNotificationRecipient: async () => true,
            findById: async () => ({ fullName: 'Test Doctor', role: 'doctor' }),
          },
        },
        {
          provide: ConsultationCallService,
          useValue: {
            authorizeParticipant: async (_id: string, user: string) => ({
              consultationId,
              peerId: user === callerId ? calleeId : callerId,
            }),
            isCallEligible: async () => true,
            getIceServers: async () => ({
              data: { iceServers: [], expiresAt: new Date().toISOString() },
            }),
          },
        },
        {
          provide: CALL_INVITATIONS,
          useValue: {
            find: async () => record,
            active: async () => record,
            transition: async (
              _previous: unknown,
              status: CallInvitation['status'],
              _actor: string,
              calleeFamily: string,
            ) =>
              (record = {
                ...record,
                status,
                calleeFamily,
                version: record.version + 1,
              }),
          },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(context: import('@nestjs/common').ExecutionContext) {
          const req = context.switchToHttp().getRequest();
          req.user = new JwtService({ secret }).verify(
            req.headers.authorization.slice(7),
          );
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }),
    );
    await app.listen(0, '127.0.0.1');
  });

  beforeEach(() => {
    ready.clear();
    sessions.getActiveFamily.mockImplementation(async (_user, sid) =>
      sid === 'revoked' ? null : sid,
    );
    sessions.isActiveFamily.mockResolvedValue(true);
    const now = new Date();
    record = {
      id: callId,
      consultationId,
      callerId,
      calleeId,
      callerFamily: 'caller-family',
      mode: 'video',
      status: 'ringing',
      version: 1,
      createdAt: now,
      updatedAt: now,
      expiresAt: new Date(now.getTime() + 30_000),
    };
  });

  afterAll(async () => app?.close());

  function bearer(sub: string, sid: string) {
    return 'Bearer ' + app.get(JwtService).sign({ sub, sid });
  }

  it('keeps lookup private and accepts only for the receiving session family', async () => {
    const lookup = '/call-invitations/' + callId;
    const actions =
      '/consultations/' +
      consultationId +
      '/call-invitations/' +
      callId +
      '/actions';
    await request(app.getHttpServer())
      .get(lookup)
      .set('Authorization', bearer(id(), 'outside'))
      .expect(404);
    await request(app.getHttpServer())
      .get(lookup)
      .set('Authorization', bearer(calleeId, 'revoked'))
      .expect(403);
    await request(app.getHttpServer())
      .post(actions)
      .set('Authorization', bearer(callerId, 'caller-family'))
      .send({ action: 'accept' })
      .expect(403);
    const accepted = await request(app.getHttpServer())
      .post(actions)
      .set('Authorization', bearer(calleeId, 'winning-family'))
      .send({ action: 'accept' })
      .expect(201);
    expect(accepted.body).toMatchObject({
      status: 'accepted',
      callerName: 'Test Doctor',
      callerRole: 'doctor',
    });
    expect(accepted.body).not.toHaveProperty('calleeFamily');
    await request(app.getHttpServer())
      .post(actions)
      .set('Authorization', bearer(calleeId, 'other-family'))
      .send({ action: 'accept' })
      .expect(403);
    const service = app.get(CallInvitationsService);
    await expect(
      service.authorizeMedia(consultationId, calleeId, 'winning-family'),
    ).resolves.toBe(callId);
    await expect(
      service.authorizeMedia(consultationId, calleeId, 'other-family'),
    ).rejects.toThrow('CALL_ACCEPTANCE_REQUIRED');
  });

  it('gates Socket.IO join on acceptance and offer on both ready messages', async () => {
    const open = async (user: string, sid: string) => {
      const url = (await app.getUrl()).replace(/^http/, 'ws');
      const socket = new WebSocket(
        url + '/socket.io/?EIO=4&transport=websocket',
      );
      const next = (prefix: string) =>
        new Promise<string>((resolve, reject) => {
          const timer = setTimeout(() => {
            socket.removeEventListener('message', receive);
            reject(new Error('Socket.IO response timeout'));
          }, 3000);
          function receive(event: MessageEvent) {
            const message = String(event.data);
            if (!message.startsWith(prefix)) return;
            clearTimeout(timer);
            socket.removeEventListener('message', receive);
            resolve(message);
          }
          socket.addEventListener('message', receive);
        });
      await next('0');
      const joined = next('40/consultations,');
      socket.send(
        '40/consultations,' +
          JSON.stringify({ token: bearer(user, sid).slice(7) }),
      );
      await joined;
      let sequence = 0;
      return {
        socket,
        async send(event: string, body: object, fail = false) {
          const ackId = String(++sequence);
          const response = next(
            fail
              ? '42/consultations,["exception"'
              : '43/consultations,' + ackId,
          );
          socket.send(
            '42/consultations,' + ackId + JSON.stringify([event, body]),
          );
          return response;
        },
      };
    };
    const caller = await open(callerId, 'caller-family');
    const callee = await open(calleeId, 'callee-family');
    try {
      await caller.send('call.v1.join', { consultationId }, true);
      record = {
        ...record,
        status: 'accepted',
        calleeFamily: 'callee-family',
        version: 2,
      };
      await caller.send('call.v1.join', { consultationId });
      await callee.send('call.v1.join', { consultationId });
      const offer = {
        consultationId,
        description: { type: 'offer', sdp: 'synthetic' },
      };
      expect(await caller.send('call.v1.offer', offer, true)).toContain(
        'Both participants must be ready',
      );
      await caller.send('call.v1.ready', { consultationId });
      expect(await callee.send('call.v1.ready', { consultationId })).toContain(
        '"peerReady":true',
      );
      expect(await caller.send('call.v1.offer', offer)).toContain(
        '"accepted":true',
      );
    } finally {
      caller.socket.close();
      callee.socket.close();
    }
  });
});
