import { LATEST_SCHEMA_VERSION } from '../database/migrations/migration-registry';

function isAllowedGoogleMobileRedirect(value: string): boolean {
  try {
    const redirect = new URL(value);
    if (redirect.username || redirect.password) return false;
    if (redirect.protocol === 'healthcare:') return Boolean(redirect.hostname);
    if (redirect.protocol === 'https:') return Boolean(redirect.hostname);
    return redirect.protocol === 'http:' && redirect.hostname === 'localhost';
  } catch {
    return false;
  }
}

export type NodeEnvironment = 'development' | 'test' | 'staging' | 'production';

const NODE_ENVIRONMENTS = new Set<NodeEnvironment>([
  'development',
  'test',
  'staging',
  'production',
]);

function requiredString(config: Record<string, unknown>, key: string): string {
  const value = config[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${key} is required`);
  }
  return value.trim();
}

function integer(
  config: Record<string, unknown>,
  key: string,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const raw = config[key] ?? fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${key} must be an integer from ${minimum} to ${maximum}`);
  }
  return value;
}

function optionalInteger(
  config: Record<string, unknown>,
  key: string,
  minimum: number,
  maximum: number,
): number | undefined {
  if (config[key] === undefined || config[key] === '') return undefined;
  return integer(config, key, minimum, minimum, maximum);
}

function boolean(
  config: Record<string, unknown>,
  key: string,
  fallback: boolean,
): boolean {
  const raw = config[key];
  if (raw === undefined || raw === '') return fallback;
  if (raw === true || raw === 'true') return true;
  if (raw === false || raw === 'false') return false;
  throw new Error(`${key} must be true or false`);
}

function stringValue(
  config: Record<string, unknown>,
  key: string,
  fallback: string,
): string {
  const value = config[key];
  if (value === undefined || value === '') return fallback;
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new Error(`${key} must be a string`);
  }
  return String(value);
}

function normalizePath(
  config: Record<string, unknown>,
  key: string,
  fallback: string,
): string {
  const normalized = stringValue(config, key, fallback)
    .trim()
    .replace(/^\/+|\/+$/g, '');
  if (!normalized) throw new Error('API_PREFIX cannot be empty');
  return normalized;
}

export function validateEnvironment(
  input: Record<string, unknown>,
): Record<string, unknown> {
  const config = { ...input };
  const nodeEnv = stringValue(
    config,
    'NODE_ENV',
    'development',
  ) as NodeEnvironment;
  if (!NODE_ENVIRONMENTS.has(nodeEnv)) {
    throw new Error(
      'NODE_ENV must be development, test, staging or production',
    );
  }

  const jwtSecret = requiredString(config, 'JWT_SECRET');
  if (jwtSecret.length < 32) {
    throw new Error('JWT_SECRET must contain at least 32 characters');
  }

  const mockRefunds = boolean(config, 'BILLING_MOCK_REFUNDS_ENABLED', false);
  const mockRefundScenario = stringValue(
    config,
    'BILLING_MOCK_REFUND_SCENARIO',
    'success',
  ).trim();
  if (mockRefunds && !boolean(config, 'VNPAY_SANDBOX', true))
    throw new Error('Mock refunds require VNPAY_SANDBOX=true');
  if (
    !['success', 'fail_then_success', 'timeout_then_success'].includes(
      mockRefundScenario,
    )
  )
    throw new Error('Invalid mock refund scenario');

  const mongodbUri = requiredString(config, 'MONGODB_URI');
  if (!/^mongodb(?:\+srv)?:\/\//.test(mongodbUri)) {
    throw new Error('MONGODB_URI must be a MongoDB connection string');
  }

  const corsOrigins = stringValue(
    config,
    'CORS_ORIGINS',
    nodeEnv === 'production'
      ? ''
      : 'http://localhost:5173,http://localhost:5174',
  )
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (corsOrigins.length === 0 || corsOrigins.includes('*')) {
    throw new Error('CORS_ORIGINS must be a non-empty allowlist without *');
  }

  const swaggerEnabled = boolean(
    config,
    'SWAGGER_ENABLED',
    nodeEnv !== 'production',
  );
  if (nodeEnv === 'production' && swaggerEnabled) {
    throw new Error('SWAGGER_ENABLED must be false in production');
  }

  const throttleEnabled = boolean(
    config,
    'THROTTLE_ENABLED',
    nodeEnv === 'staging' || nodeEnv === 'production',
  );
  const automaticSchemaChanges =
    nodeEnv === 'development' || nodeEnv === 'test';
  const redisNamespace = stringValue(
    config,
    'REDIS_NAMESPACE',
    'healthcare',
  ).trim();
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(redisNamespace)) {
    throw new Error(
      'REDIS_NAMESPACE must contain only letters, numbers, _ or -',
    );
  }

  const bodyLimit = stringValue(config, 'BODY_LIMIT', '1mb')
    .trim()
    .toLowerCase();
  if (!/^\d+(?:kb|mb)$/.test(bodyLimit)) {
    throw new Error('BODY_LIMIT must use the form 256kb or 1mb');
  }
  const googleOauthEnabled = boolean(config, 'GOOGLE_OAUTH_ENABLED', false);
  const googleOauthClientId = stringValue(
    config,
    'GOOGLE_OAUTH_CLIENT_ID',
    '',
  ).trim();
  const googleOauthClientSecret = stringValue(
    config,
    'GOOGLE_OAUTH_CLIENT_SECRET',
    '',
  ).trim();
  const googleOauthCallbackUrl = stringValue(
    config,
    'GOOGLE_OAUTH_CALLBACK_URL',
    '',
  ).trim();
  const oauthStateEncryptionSecret = stringValue(
    config,
    'OAUTH_STATE_ENCRYPTION_SECRET',
    '',
  ).trim();
  const googleOauthMobileRedirectUrl = stringValue(
    config,
    'GOOGLE_OAUTH_MOBILE_REDIRECT_URL',
    '',
  ).trim();
  const googleMapsPlacesEnabled = boolean(
    config,
    'GOOGLE_MAPS_PLACES_ENABLED',
    false,
  );
  const googleMapsApiKey = stringValue(
    config,
    'GOOGLE_MAPS_API_KEY',
    '',
  ).trim();
  const notificationFcmEnabled = boolean(
    config,
    'NOTIFICATION_FCM_ENABLED',
    false,
  );
  const pushTokenKey = stringValue(config, 'PUSH_TOKEN_ENCRYPTION_KEY', '');
  const previousPushTokenKey = stringValue(
    config,
    'PUSH_TOKEN_PREVIOUS_ENCRYPTION_KEY',
    '',
  );
  if (previousPushTokenKey && !/^[a-f\d]{64}$/i.test(previousPushTokenKey))
    throw new Error(
      'PUSH_TOKEN_PREVIOUS_ENCRYPTION_KEY requires 32 bytes encoded as hex',
    );
  if (notificationFcmEnabled && !/^[a-f\d]{64}$/i.test(pushTokenKey))
    throw new Error(
      'PUSH_TOKEN_ENCRYPTION_KEY requires 32 bytes encoded as hex when FCM is enabled',
    );
  const fcmProjectId = stringValue(config, 'FCM_PROJECT_ID', '').trim();
  if (notificationFcmEnabled && !fcmProjectId) {
    throw new Error(
      'FCM_PROJECT_ID is required when NOTIFICATION_FCM_ENABLED is true',
    );
  }
  const rtcEnabled = boolean(config, 'RTC_ENABLED', false);
  const rtcInvitationsEnabled = boolean(
    config,
    'RTC_INVITATIONS_ENABLED',
    false,
  );
  const rtcAndroidRingingEnabled = boolean(
    config,
    'RTC_ANDROID_RINGING_ENABLED',
    false,
  );
  if (rtcInvitationsEnabled && !rtcEnabled)
    throw new Error('RTC_INVITATIONS_ENABLED requires RTC_ENABLED');
  if (
    rtcAndroidRingingEnabled &&
    (!rtcInvitationsEnabled || !notificationFcmEnabled)
  )
    throw new Error(
      'RTC_ANDROID_RINGING_ENABLED requires enabled invitations and FCM',
    );
  const rtcTurnUrls = stringValue(config, 'RTC_TURN_URLS', '').trim();
  const rtcTurnSecret = stringValue(config, 'RTC_TURN_SHARED_SECRET', '');
  const rtcTurnProvider = stringValue(
    config,
    'RTC_TURN_PROVIDER',
    'shared-secret',
  ).trim();
  if (!['shared-secret', 'metered'].includes(rtcTurnProvider))
    throw new Error('RTC_TURN_PROVIDER must be shared-secret or metered');
  const meteredStun = stringValue(config, 'RTC_METERED_STUN_URLS', '').trim();
  const meteredTurn = stringValue(config, 'RTC_METERED_TURN_URLS', '').trim();
  const meteredUser = stringValue(
    config,
    'RTC_METERED_TURN_USERNAME',
    '',
  ).trim();
  const meteredCredential = stringValue(
    config,
    'RTC_METERED_TURN_CREDENTIAL',
    '',
  ).trim();
  const validIceUrls = (value: string, schemes: string) =>
    value.split(',').every((part) => {
      const url = part.trim();
      const match = new RegExp(
        `^(?:${schemes}):(?:\\[[0-9a-fA-F:]+\\]|[a-zA-Z0-9.-]+)(?::([1-9][0-9]{0,4}))?(?:\\?transport=(?:udp|tcp))?$`,
      ).exec(url);
      return !!match && (!match[1] || Number(match[1]) <= 65535);
    });
  if (
    rtcEnabled &&
    rtcTurnProvider === 'shared-secret' &&
    (!rtcTurnUrls || rtcTurnSecret.trim().length < 32)
  )
    throw new Error(
      'RTC_TURN_URLS and a 32-character RTC_TURN_SHARED_SECRET are required when RTC_ENABLED is true',
    );
  if (
    rtcEnabled &&
    rtcTurnProvider === 'metered' &&
    (!meteredTurn ||
      !meteredUser ||
      !meteredCredential ||
      !validIceUrls(meteredTurn, 'turn|turns') ||
      (meteredStun && !validIceUrls(meteredStun, 'stun|stuns')))
  )
    throw new Error('Metered TURN configuration is missing or invalid');
  if (googleMapsPlacesEnabled && !googleMapsApiKey) {
    throw new Error(
      'GOOGLE_MAPS_API_KEY is required when GOOGLE_MAPS_PLACES_ENABLED=true',
    );
  }
  const vnpayMobileReturnDeepLink = stringValue(
    config,
    'VNPAY_MOBILE_RETURN_DEEP_LINK',
    'healthcare://premium?vnpay=return',
  ).trim();
  if (
    googleOauthEnabled &&
    (!googleOauthClientId ||
      !googleOauthClientSecret ||
      !googleOauthCallbackUrl ||
      oauthStateEncryptionSecret.length < 32)
  ) {
    throw new Error(
      'Google OAuth requires client credentials, callback URL and a 32+ character OAUTH_STATE_ENCRYPTION_SECRET',
    );
  }
  if (
    googleOauthMobileRedirectUrl &&
    !isAllowedGoogleMobileRedirect(googleOauthMobileRedirectUrl)
  ) {
    throw new Error(
      'GOOGLE_OAUTH_MOBILE_REDIRECT_URL must use healthcare://, https://, or http://localhost',
    );
  }
  if (
    vnpayMobileReturnDeepLink &&
    !/^(?:healthcare:\/\/|https:\/\/|http:\/\/localhost(?::\d+)?(?:\/|$))/i.test(
      vnpayMobileReturnDeepLink,
    )
  ) {
    throw new Error(
      'VNPAY_MOBILE_RETURN_DEEP_LINK must use healthcare://, https://, or http://localhost',
    );
  }

  return {
    ...config,
    CARE_MONITORING_AUTOMATION_ENABLED: boolean(
      config,
      'CARE_MONITORING_AUTOMATION_ENABLED',
      false,
    ),
    FAMILY_COMPANION_ENABLED: boolean(
      config,
      'FAMILY_COMPANION_ENABLED',
      false,
    ),
    FAMILY_INVITATION_BASE_URL: stringValue(
      config,
      'FAMILY_INVITATION_BASE_URL',
      'http://localhost:5173/family-links/redeem?token=',
    ),
    CONSULTATION_STALE_RECOVERY_ENABLED: boolean(
      config,
      'CONSULTATION_STALE_RECOVERY_ENABLED',
      false,
    ),
    CARE_REPORT_EXPORT_ARTIFACT_TTL_MINUTES: optionalInteger(
      config,
      'CARE_REPORT_EXPORT_ARTIFACT_TTL_MINUTES',
      1,
      525_600,
    ),
    CARE_REPORT_EXPORT_SIGNED_URL_TTL_SECONDS: optionalInteger(
      config,
      'CARE_REPORT_EXPORT_SIGNED_URL_TTL_SECONDS',
      1,
      86_400,
    ),
    BILLING_MOCK_REFUNDS_ENABLED: mockRefunds,
    BILLING_MOCK_REFUND_SCENARIO: mockRefundScenario,
    VNPAY_ENABLED: boolean(config, 'VNPAY_ENABLED', false),
    VNPAY_SANDBOX: boolean(config, 'VNPAY_SANDBOX', true),
    VNPAY_TMN_CODE: stringValue(config, 'VNPAY_TMN_CODE', '').trim(),
    VNPAY_HASH_SECRET: stringValue(config, 'VNPAY_HASH_SECRET', '').trim(),
    VNPAY_RETURN_URL: stringValue(config, 'VNPAY_RETURN_URL', '').trim(),
    VNPAY_MOBILE_RETURN_DEEP_LINK: vnpayMobileReturnDeepLink,
    PAYMENT_RECONCILIATION_ENABLED: boolean(
      config,
      'PAYMENT_RECONCILIATION_ENABLED',
      false,
    ),
    GOOGLE_OAUTH_ENABLED: googleOauthEnabled,
    GOOGLE_OAUTH_ALLOW_SIGNUP: boolean(
      config,
      'GOOGLE_OAUTH_ALLOW_SIGNUP',
      false,
    ),
    GOOGLE_OAUTH_CLIENT_ID: googleOauthClientId,
    GOOGLE_OAUTH_CLIENT_SECRET: googleOauthClientSecret,
    GOOGLE_OAUTH_CALLBACK_URL: googleOauthCallbackUrl,
    GOOGLE_OAUTH_MOBILE_REDIRECT_URL: googleOauthMobileRedirectUrl,
    OAUTH_STATE_ENCRYPTION_SECRET: oauthStateEncryptionSecret,
    FACILITY_DIRECTORY_ENABLED: boolean(
      config,
      'FACILITY_DIRECTORY_ENABLED',
      false,
    ),
    GOOGLE_MAPS_PLACES_ENABLED: googleMapsPlacesEnabled,
    GOOGLE_MAPS_API_KEY: googleMapsApiKey,
    FACILITY_FRESHNESS_DAYS: integer(
      config,
      'FACILITY_FRESHNESS_DAYS',
      180,
      1,
      3_650,
    ),
    GOOGLE_MAPS_REQUESTS_PER_MINUTE_PER_ACTOR: integer(
      config,
      'GOOGLE_MAPS_REQUESTS_PER_MINUTE_PER_ACTOR',
      5,
      1,
      100,
    ),
    GOOGLE_MAPS_REQUESTS_PER_MINUTE_GLOBAL: integer(
      config,
      'GOOGLE_MAPS_REQUESTS_PER_MINUTE_GLOBAL',
      60,
      1,
      1_000,
    ),
    NODE_ENV: nodeEnv,
    PORT: integer(config, 'PORT', 3000, 1, 65_535),
    API_PREFIX: normalizePath(config, 'API_PREFIX', 'api'),
    API_VERSION: stringValue(config, 'API_VERSION', '1').trim(),
    SOCKET_PATH: `/${normalizePath(config, 'SOCKET_PATH', 'socket.io')}`,
    CORS_ORIGINS: corsOrigins.join(','),
    TRUST_PROXY: stringValue(config, 'TRUST_PROXY', 'loopback').trim(),
    SWAGGER_ENABLED: swaggerEnabled,
    THROTTLE_ENABLED: throttleEnabled,
    SWAGGER_PATH: normalizePath(config, 'SWAGGER_PATH', 'api/docs'),
    BODY_LIMIT: bodyLimit,
    HTTP_THROTTLE_TTL_MS: integer(
      config,
      'HTTP_THROTTLE_TTL_MS',
      60_000,
      1_000,
      3_600_000,
    ),
    HTTP_THROTTLE_LIMIT: integer(
      config,
      'HTTP_THROTTLE_LIMIT',
      120,
      1,
      100_000,
    ),
    WS_THROTTLE_TTL_MS: integer(
      config,
      'WS_THROTTLE_TTL_MS',
      10_000,
      1_000,
      3_600_000,
    ),
    WS_THROTTLE_LIMIT: integer(config, 'WS_THROTTLE_LIMIT', 30, 1, 100_000),
    MAX_IMAGES: integer(config, 'MAX_IMAGES', 5, 1, 20),
    MAX_CHAT_ATTACHMENTS: integer(config, 'MAX_CHAT_ATTACHMENTS', 5, 1, 20),
    MAX_CHAT_ATTACHMENT_SIZE_BYTES: integer(
      config,
      'MAX_CHAT_ATTACHMENT_SIZE_BYTES',
      15_728_640,
      1_024,
      104_857_600,
    ),
    MAX_FILE_SIZE: integer(
      config,
      'MAX_FILE_SIZE',
      52_428_800,
      1_024,
      104_857_600,
    ),
    SMTP_PORT: integer(config, 'SMTP_PORT', 587, 1, 65_535),
    SMTP_SECURE: boolean(config, 'SMTP_SECURE', false),
    MONGODB_URI: mongodbUri,
    JWT_SECRET: jwtSecret,
    REDIS_URL: stringValue(
      config,
      'REDIS_URL',
      'redis://127.0.0.1:16379',
    ).trim(),
    REDIS_NAMESPACE: redisNamespace,
    REDIS_CONNECT_TIMEOUT_MS: integer(
      config,
      'REDIS_CONNECT_TIMEOUT_MS',
      5_000,
      100,
      60_000,
    ),
    REDIS_COMMAND_TIMEOUT_MS: integer(
      config,
      'REDIS_COMMAND_TIMEOUT_MS',
      1_500,
      100,
      60_000,
    ),
    CONSULTATION_HEARTBEAT_TTL_SECONDS: integer(
      config,
      'CONSULTATION_HEARTBEAT_TTL_SECONDS',
      90,
      15,
      600,
    ),
    NOTIFICATION_CAMPAIGNS_ENABLED: boolean(
      config,
      'NOTIFICATION_CAMPAIGNS_ENABLED',
      false,
    ),
    NOTIFICATION_FCM_ENABLED: notificationFcmEnabled,
    FCM_PROJECT_ID: fcmProjectId,
    RTC_ENABLED: rtcEnabled,
    RTC_INVITATIONS_ENABLED: rtcInvitationsEnabled,
    RTC_ANDROID_RINGING_ENABLED: rtcAndroidRingingEnabled,
    RTC_TURN_PROVIDER: rtcTurnProvider,
    RTC_METERED_STUN_URLS: meteredStun,
    RTC_METERED_TURN_URLS: meteredTurn,
    RTC_METERED_TURN_USERNAME: meteredUser,
    RTC_METERED_TURN_CREDENTIAL: meteredCredential,
    RTC_TURN_URLS: rtcTurnUrls,
    RTC_TURN_SHARED_SECRET: rtcTurnSecret,
    RTC_TURN_CREDENTIAL_TTL_SECONDS: integer(
      config,
      'RTC_TURN_CREDENTIAL_TTL_SECONDS',
      300,
      60,
      1800,
    ),
    MONGO_SERVER_SELECTION_TIMEOUT_MS: integer(
      config,
      'MONGO_SERVER_SELECTION_TIMEOUT_MS',
      5_000,
      100,
      60_000,
    ),
    DB_AUTO_INDEX: boolean(config, 'DB_AUTO_INDEX', automaticSchemaChanges),
    DB_AUTO_CREATE: boolean(config, 'DB_AUTO_CREATE', automaticSchemaChanges),
    MIN_SCHEMA_VERSION: integer(
      config,
      'MIN_SCHEMA_VERSION',
      automaticSchemaChanges ? 0 : LATEST_SCHEMA_VERSION,
      0,
      Number.MAX_SAFE_INTEGER,
    ),
  };
}
