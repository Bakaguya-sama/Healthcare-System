import { createClient } from 'redis';
import { ConfigService } from '@nestjs/config';
import { RedisKeyService } from '../src/infrastructure/redis/redis-key.service';
import { RedisService } from '../src/infrastructure/redis/redis.service';
import { RedisConsultationCallSignalingAdapter } from '../src/modules/consultations/infrastructure/redis-consultation-call-signaling.adapter';
import { callLeaseKey } from '../src/modules/consultations/application/ports/consultation-call-signaling.port';

jest.setTimeout(30_000);
const redisUrl = process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:16379/12';

describe('consultation call Redis signaling integration', () => {
  let redisA: RedisService;
  let redisB: RedisService;
  let adapterA: RedisConsultationCallSignalingAdapter;
  let adapterB: RedisConsultationCallSignalingAdapter;
  const config = { get: (key: string) => key === 'RTC_ENABLED', getOrThrow: (key: string) => key === 'REDIS_NAMESPACE' ? 'healthcare_e4_test' : 2_000 } as unknown as ConfigService;

  beforeAll(async () => {
    redisA = new RedisService(createClient({ url: redisUrl }) as never, config);
    redisB = new RedisService(createClient({ url: redisUrl }) as never, config);
    await Promise.all([redisA.onModuleInit(), redisB.onModuleInit()]);
    const keys = new RedisKeyService(config);
    adapterA = new RedisConsultationCallSignalingAdapter(redisA, keys, config);
    adapterB = new RedisConsultationCallSignalingAdapter(redisB, keys, config);
    await Promise.all([adapterA.onModuleInit(), adapterB.onModuleInit()]);
  });

  afterAll(async () => {
    await Promise.all([adapterA?.onApplicationShutdown(), adapterB?.onApplicationShutdown()]);
    await Promise.all([redisA?.onApplicationShutdown(), redisB?.onApplicationShutdown()]);
  });

  it('coordinates one active socket per participant and relays between two API instances', async () => {
    const consultationId = `rtc-test-${Date.now()}`;
    const patientId = `patient-${Date.now()}`;
    const doctorId = `doctor-${Date.now()}`;
    expect(await adapterA.claim(consultationId, patientId, 'socket-a')).toBe(true);
    expect(await adapterB.claim(consultationId, patientId, 'socket-b')).toBe(false);
    expect(await adapterB.heartbeat(consultationId, patientId, 'socket-b')).toBe(false);
    expect(await adapterB.claim(consultationId, doctorId, 'socket-c')).toBe(true);

    const received = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('cross-instance signal timeout')), 3_000);
      adapterB.setSignalHandler((signal) => {
        if (signal.consultationId === consultationId && signal.toUserId === doctorId && signal.type === 'offer' && signal.toSocketId === 'socket-c') {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    await adapterA.publish({ consultationId, fromUserId: patientId, toUserId: doctorId, type: 'offer', payload: { description: { type: 'offer', sdp: 'synthetic-only' } } });
    await received;
    expect(await adapterA.release(consultationId, patientId, 'socket-b')).toBe(false);
    expect(await adapterA.release(consultationId, patientId, 'socket-a')).toBe(true);
    expect(await adapterB.release(consultationId, doctorId, 'socket-c')).toBe(true);
  });

  it('broadcasts a revoked auth session to another API instance', async () => {
    const userId = `user-${Date.now()}`;
    const sessionId = `session-${Date.now()}`;
    const received = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('session revocation timeout')), 3_000);
      adapterB.setSessionRevocationHandler((event) => {
        if (event.userId === userId && event.sessionId === sessionId) {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    await adapterA.publishSessionRevoked({ userId, sessionId });
    await received;
  });

  it('isolates readiness and release to the socket and invitation that own the lease', async () => {
    const consultationId = 'rtc02-' + Date.now();
    const current = callLeaseKey(consultationId, 'current');
    const replacement = callLeaseKey(consultationId, 'replacement');
    await adapterA.claim(current, 'patient', 'socket-a');
    await adapterB.claim(replacement, 'patient', 'socket-a');
    expect(await adapterB.markReady(current, 'patient', 'wrong-socket')).toBe(false);
    expect(await adapterB.markReady(current, 'patient', 'socket-a')).toBe(true);
    expect(await adapterA.isReady(current, 'patient')).toBe(true);
    expect(await adapterA.isReady(replacement, 'patient')).toBe(false);
    await adapterB.release(current, 'patient', 'socket-a');
    expect(await adapterA.isReady(current, 'patient')).toBe(false);
    expect(await adapterA.getActiveSocketId(replacement, 'patient')).toBe('socket-a');
    await adapterB.release(replacement, 'patient', 'socket-a');
  });

  it('routes consultation end to the sockets that held the leases before cleanup', async () => {
    const consultationId = `rtc-end-${Date.now()}`;
    const patientId = `patient-end-${Date.now()}`;
    const doctorId = `doctor-end-${Date.now()}`;
    await adapterA.claim(consultationId, patientId, 'end-patient-socket');
    await adapterB.claim(consultationId, doctorId, 'end-doctor-socket');
    const received = new Promise<string[]>((resolve, reject) => {
      const sockets: string[] = [];
      const timer = setTimeout(() => reject(new Error('end signal timeout')), 3_000);
      adapterB.setSignalHandler((signal) => {
        if (signal.consultationId !== consultationId || signal.type !== 'end') return;
        sockets.push(signal.toSocketId ?? '');
        if (sockets.length === 2) { clearTimeout(timer); resolve(sockets); }
      });
    });
    await adapterA.closeConsultation(consultationId, patientId, doctorId, 'consultation_closed');
    expect((await received).sort()).toEqual(['end-doctor-socket', 'end-patient-socket']);
    expect(await adapterA.isPresent(consultationId, patientId)).toBe(false);
    expect(await adapterA.isPresent(consultationId, doctorId)).toBe(false);
  });
});
