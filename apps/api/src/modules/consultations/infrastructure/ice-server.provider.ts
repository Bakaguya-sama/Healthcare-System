import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'node:crypto';
import type {
  IceServerProvider,
  IceServerConfiguration,
} from '../application/ports/ice-server-provider.port';

const urls = (value: string) =>
  value
    .split(',')
    .map((url) => url.trim())
    .filter(Boolean);

@Injectable()
export class MeteredIceServerProvider implements IceServerProvider {
  constructor(private readonly config: ConfigService) {}
  getIceServers(): IceServerConfiguration {
    const stun = urls(this.config.get<string>('RTC_METERED_STUN_URLS') ?? '');
    const turn = urls(this.config.get<string>('RTC_METERED_TURN_URLS') ?? '');
    const username = this.config.get<string>('RTC_METERED_TURN_USERNAME') ?? '';
    const credential =
      this.config.get<string>('RTC_METERED_TURN_CREDENTIAL') ?? '';
    if (!turn.length || !username || !credential)
      throw new ServiceUnavailableException('Call relay is not configured');
    return {
      iceServers: [
        ...(stun.length ? [{ urls: stun }] : []),
        { urls: turn, username, credential },
      ],
      expiresAt: null,
    };
  }
}

@Injectable()
export class SharedSecretIceServerProvider implements IceServerProvider {
  constructor(private readonly config: ConfigService) {}
  getIceServers(actorId: string): IceServerConfiguration {
    const turn = urls(this.config.get<string>('RTC_TURN_URLS') ?? '');
    const secret = this.config.get<string>('RTC_TURN_SHARED_SECRET') ?? '';
    if (!turn.length || secret.length < 32)
      throw new ServiceUnavailableException('Call relay is not configured');
    const ttl =
      this.config.get<number>('RTC_TURN_CREDENTIAL_TTL_SECONDS') ?? 300;
    const expires = Math.floor(Date.now() / 1000) + ttl;
    const username = `${expires}:${actorId}`;
    const credential = createHmac('sha1', secret)
      .update(username)
      .digest('base64');
    return {
      iceServers: [{ urls: turn, username, credential }],
      expiresAt: new Date(expires * 1000).toISOString(),
    };
  }
}
