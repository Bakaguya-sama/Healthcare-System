import { validateEnvironment } from './environment.validation';

const validConfig = {
  NODE_ENV: 'production',
  MONGODB_URI: 'mongodb://mongo:27017/healthcare',
  JWT_SECRET: 'a-production-secret-with-32-characters',
  CORS_ORIGINS: 'https://app.example.com',
  SWAGGER_ENABLED: 'false',
};

describe('validateEnvironment', () => {
  it('normalizes supported runtime values', () => {
    expect(
      validateEnvironment({
        ...validConfig,
        NODE_ENV: 'test',
        PORT: '3100',
        API_PREFIX: '/api/',
        SOCKET_PATH: 'realtime',
        SWAGGER_ENABLED: 'true',
      }),
    ).toMatchObject({
      PORT: 3100,
      API_PREFIX: 'api',
      SOCKET_PATH: '/realtime',
      SWAGGER_ENABLED: true,
      THROTTLE_ENABLED: false,
    });
  });

  it.each(['development', 'test', 'staging', 'production'])(
    'permits explicitly enabled mock refunds with VNPAY Sandbox in %s',
    (NODE_ENV) => {
      const config = {
        ...validConfig,
        NODE_ENV,
        BILLING_MOCK_REFUNDS_ENABLED: 'true',
      };
      expect(
        validateEnvironment({ ...config, VNPAY_SANDBOX: 'true' }),
      ).toMatchObject({
        BILLING_MOCK_REFUNDS_ENABLED: true,
        VNPAY_SANDBOX: true,
      });
      expect(() =>
        validateEnvironment({ ...config, VNPAY_SANDBOX: 'false' }),
      ).toThrow('Mock refunds require VNPAY_SANDBOX=true');
    },
  );

  it('enables throttling by default only in staging and production', () => {
    expect(validateEnvironment(validConfig).THROTTLE_ENABLED).toBe(true);
    expect(
      validateEnvironment({
        ...validConfig,
        NODE_ENV: 'development',
        SWAGGER_ENABLED: 'true',
      }).THROTTLE_ENABLED,
    ).toBe(false);
    expect(
      validateEnvironment({
        ...validConfig,
        THROTTLE_ENABLED: 'false',
      }).THROTTLE_ENABLED,
    ).toBe(false);
  });

  it('disables automatic Mongo schema changes outside development and test', () => {
    expect(validateEnvironment(validConfig)).toMatchObject({
      DB_AUTO_INDEX: false,
      DB_AUTO_CREATE: false,
    });
    expect(
      validateEnvironment({
        ...validConfig,
        NODE_ENV: 'development',
        SWAGGER_ENABLED: 'true',
      }),
    ).toMatchObject({ DB_AUTO_INDEX: true, DB_AUTO_CREATE: true });
  });

  it('rejects a missing production CORS allowlist', () => {
    expect(() =>
      validateEnvironment({ ...validConfig, CORS_ORIGINS: undefined }),
    ).toThrow('CORS_ORIGINS');
  });

  it('rejects weak secrets and production Swagger exposure', () => {
    expect(() =>
      validateEnvironment({ ...validConfig, JWT_SECRET: 'weak' }),
    ).toThrow('JWT_SECRET');
    expect(() =>
      validateEnvironment({ ...validConfig, SWAGGER_ENABLED: 'true' }),
    ).toThrow('SWAGGER_ENABLED');
  });

  it('validates explicit CareReport export retention without inventing defaults', () => {
    expect(
      validateEnvironment({
        ...validConfig,
        CARE_REPORT_EXPORT_ARTIFACT_TTL_MINUTES: '60',
        CARE_REPORT_EXPORT_SIGNED_URL_TTL_SECONDS: '120',
      }),
    ).toMatchObject({
      CARE_REPORT_EXPORT_ARTIFACT_TTL_MINUTES: 60,
      CARE_REPORT_EXPORT_SIGNED_URL_TTL_SECONDS: 120,
    });
    expect(validateEnvironment(validConfig)).toMatchObject({
      CARE_REPORT_EXPORT_ARTIFACT_TTL_MINUTES: undefined,
      CARE_REPORT_EXPORT_SIGNED_URL_TTL_SECONDS: undefined,
    });
    expect(() =>
      validateEnvironment({
        ...validConfig,
        CARE_REPORT_EXPORT_SIGNED_URL_TTL_SECONDS: '0',
      }),
    ).toThrow('CARE_REPORT_EXPORT_SIGNED_URL_TTL_SECONDS');
  });

  it('validates Google mobile redirects with URL parsing and no credential host tricks', () => {
    const oauth = {
      ...validConfig,
      GOOGLE_OAUTH_MOBILE_REDIRECT_URL: 'healthcare://oauth/callback',
    };
    expect(validateEnvironment(oauth).GOOGLE_OAUTH_MOBILE_REDIRECT_URL).toBe(
      'healthcare://oauth/callback',
    );
    expect(() =>
      validateEnvironment({
        ...validConfig,
        GOOGLE_OAUTH_MOBILE_REDIRECT_URL:
          'https://user:pass@app.example.com/callback',
      }),
    ).toThrow('GOOGLE_OAUTH_MOBILE_REDIRECT_URL');
    expect(() =>
      validateEnvironment({
        ...validConfig,
        GOOGLE_OAUTH_MOBILE_REDIRECT_URL: 'http://attacker.example/callback',
      }),
    ).toThrow('GOOGLE_OAUTH_MOBILE_REDIRECT_URL');
  });
  it('validates Metered configuration without exposing values', () => {
    const base = {
      ...validConfig,
      RTC_ENABLED: 'true',
      RTC_TURN_PROVIDER: 'metered',
      RTC_METERED_STUN_URLS: 'stun:stun.example.test:80',
      RTC_METERED_TURN_URLS: 'turns:turn.example.test:443?transport=tcp',
      RTC_METERED_TURN_USERNAME: 'synthetic-user',
      RTC_METERED_TURN_CREDENTIAL: 'synthetic-credential',
    };
    expect(validateEnvironment(base).RTC_TURN_PROVIDER).toBe('metered');
    expect(() =>
      validateEnvironment({ ...base, RTC_METERED_TURN_CREDENTIAL: '' }),
    ).toThrow('Metered TURN configuration');
    expect(() =>
      validateEnvironment({
        ...base,
        RTC_METERED_TURN_URLS: 'https://invalid.example',
      }),
    ).toThrow('Metered TURN configuration');
    expect(() =>
      validateEnvironment({
        ...base,
        RTC_METERED_TURN_URLS: 'turn:example.test:99999',
      }),
    ).toThrow('Metered TURN configuration');
    expect(() =>
      validateEnvironment({ ...base, RTC_TURN_PROVIDER: 'bad' }),
    ).toThrow('RTC_TURN_PROVIDER');
    expect(
      validateEnvironment({ ...validConfig, RTC_TURN_PROVIDER: 'metered' })
        .RTC_ENABLED,
    ).toBe(false);
  });
});
