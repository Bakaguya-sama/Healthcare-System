import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { RedisClientType } from 'redis';
import { RedisKeyService } from '../../../infrastructure/redis/redis-key.service';
import { RedisService } from '../../../infrastructure/redis/redis.service';
import type {
  ConsultationCallSignal,
  ConsultationCallSignalingPort,
  RevokedAuthSession,
} from '../application/ports/consultation-call-signaling.port';

const CALL_PARTICIPANT_TTL_SECONDS = 45;
const SIGNALS_PER_WINDOW = 120;
const SIGNAL_WINDOW_SECONDS = 10;

@Injectable()
export class RedisConsultationCallSignalingAdapter
  implements OnModuleInit, OnApplicationShutdown, ConsultationCallSignalingPort
{
  private readonly logger = new Logger(
    RedisConsultationCallSignalingAdapter.name,
  );
  private subscriber?: RedisClientType;
  private sessionRevocationHandler?: (event: RevokedAuthSession) => void;

  constructor(
    private readonly redis: RedisService,
    private readonly keys: RedisKeyService,
    private readonly config: ConfigService,
  ) {}

  async onModuleInit() {
    if (this.config.get<boolean>('RTC_ENABLED') !== true) return;
    this.subscriber = this.redis.client.duplicate();
    await this.subscriber.connect();
    await this.subscriber.subscribe(this.channelKey(), (raw) => {
      try {
        const signal = JSON.parse(raw) as ConsultationCallSignal;
        if (!signal.toUserId || !signal.consultationId || !signal.fromUserId)
          return;
        this.onSignal?.(signal);
      } catch {
        this.logger.warn('Dropped malformed consultation call signal');
      }
    });
    await this.subscriber.subscribe(this.sessionRevokedChannelKey(), (raw) => {
      try {
        const event = JSON.parse(raw) as RevokedAuthSession;
        if (!event.userId || !event.sessionId) return;
        this.sessionRevocationHandler?.(event);
      } catch {
        this.logger.warn('Dropped malformed auth session revocation event');
      }
    });
  }

  async onApplicationShutdown() {
    if (this.subscriber?.isOpen) await this.subscriber.quit();
  }

  private onSignal?: (signal: ConsultationCallSignal) => void;
  setSignalHandler(handler: (signal: ConsultationCallSignal) => void) {
    this.onSignal = handler;
  }
  setSessionRevocationHandler(handler: (event: RevokedAuthSession) => void) {
    this.sessionRevocationHandler = handler;
  }

  async publishSessionRevoked(event: RevokedAuthSession) {
    await this.redis.run(
      this.redis.client.publish(
        this.sessionRevokedChannelKey(),
        JSON.stringify(event),
      ),
    );
  }

  async claim(consultationId: string, userId: string, socketId: string) {
    const result = await this.redis.run(
      this.redis.client.set(
        this.participantKey(consultationId, userId),
        socketId,
        { NX: true, EX: CALL_PARTICIPANT_TTL_SECONDS },
      ),
    );
    if (result === 'OK') return true;
    return (
      (await this.redis.run(
        this.redis.client.get(this.participantKey(consultationId, userId)),
      )) === socketId
    );
  }

  async heartbeat(consultationId: string, userId: string, socketId: string) {
    const result = await this.redis.run(
      this.redis.client.eval(
        "if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end; return redis.call('EXPIRE', KEYS[1], ARGV[2])",
        {
          keys: [this.participantKey(consultationId, userId)],
          arguments: [socketId, String(CALL_PARTICIPANT_TTL_SECONDS)],
        },
      ),
    );
    return Number(result) === 1;
  }

  async release(consultationId: string, userId: string, socketId: string) {
    const result = await this.redis.run(
      this.redis.client.eval(
        "if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end; return redis.call('DEL', KEYS[1])",
        {
          keys: [this.participantKey(consultationId, userId)],
          arguments: [socketId],
        },
      ),
    );
    return Number(result) === 1;
  }

  async isPresent(consultationId: string, userId: string) {
    return Boolean(
      await this.redis.run(
        this.redis.client.exists(this.participantKey(consultationId, userId)),
      ),
    );
  }

  async getActiveSocketId(consultationId: string, userId: string) {
    return this.redis.run(
      this.redis.client.get(this.participantKey(consultationId, userId)),
    );
  }

  async allowSignal(consultationId: string, userId: string) {
    const key = this.keys.build(
      'throttle',
      'rtc-signal',
      consultationId,
      userId,
    );
    const count = await this.redis.run(
      this.redis.client.eval(
        "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return n",
        { keys: [key], arguments: [String(SIGNAL_WINDOW_SECONDS)] },
      ),
    );
    return Number(count) <= SIGNALS_PER_WINDOW;
  }

  async publish(signal: ConsultationCallSignal) {
    const toSocketId = await this.getActiveSocketId(
      signal.consultationId,
      signal.toUserId,
    );
    if (!toSocketId) return;
    await this.redis.run(
      this.redis.client.publish(
        this.channelKey(),
        JSON.stringify({ ...signal, toSocketId }),
      ),
    );
  }

  async closeConsultation(
    consultationId: string,
    patientId: string,
    doctorId: string,
    reason: string,
  ) {
    if (this.config.get<boolean>('RTC_ENABLED') !== true) return;
    await Promise.all([
      this.publish({
        consultationId,
        fromUserId: 'system',
        toUserId: patientId,
        type: 'end',
        payload: { reason },
      }),
      this.publish({
        consultationId,
        fromUserId: 'system',
        toUserId: doctorId,
        type: 'end',
        payload: { reason },
      }),
    ]);
    await Promise.all([
      this.redis.run(
        this.redis.client.del(this.participantKey(consultationId, patientId)),
      ),
      this.redis.run(
        this.redis.client.del(this.participantKey(consultationId, doctorId)),
      ),
    ]);
  }

  private participantKey(consultationId: string, userId: string) {
    return this.keys.build('consultation', 'call-peer', consultationId, userId);
  }

  private channelKey() {
    return this.keys.build('consultation', 'call-signals', 'v1');
  }

  private sessionRevokedChannelKey() {
    return this.keys.build('auth', 'session-revoked', 'v1');
  }
}
