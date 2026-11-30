import { ConfigService } from '@nestjs/config';
import { MeteredIceServerProvider } from './ice-server.provider';

describe('MeteredIceServerProvider', () => {
  it('separates STUN and Metered TURN and does not invent expiry', () => {
    const values: Record<string, string> = {
      RTC_TURN_PROVIDER: 'metered',
      RTC_METERED_STUN_URLS: 'stun:stun.example.test:80',
      RTC_METERED_TURN_URLS:
        'turn:turn.example.test:80,turns:turn.example.test:443?transport=tcp',
      RTC_METERED_TURN_USERNAME: 'synthetic-user',
      RTC_METERED_TURN_CREDENTIAL: 'synthetic-password',
    };
    const provider = new MeteredIceServerProvider({
      get: (key: string) => values[key],
    } as ConfigService);
    const result = provider.getIceServers();
    expect(result.expiresAt).toBeNull();
    expect(result.iceServers[0]).toEqual({
      urls: ['stun:stun.example.test:80'],
    });
    expect(result.iceServers[1]).toEqual({
      urls: [
        'turn:turn.example.test:80',
        'turns:turn.example.test:443?transport=tcp',
      ],
      username: 'synthetic-user',
      credential: 'synthetic-password',
    });
  });
  it('fails closed when Metered configuration is incomplete', () => {
    const provider = new MeteredIceServerProvider({
      get: (key: string) => (key === 'RTC_TURN_PROVIDER' ? 'metered' : ''),
    } as ConfigService);
    expect(() => provider.getIceServers()).toThrow(
      'Call relay is not configured',
    );
  });
});
