export const DEVICE_TOKEN_REPOSITORY = Symbol('DEVICE_TOKEN_REPOSITORY');

export interface DeviceTokenRepository {
  register(input: {
    userId: string;
    token: string;
    platform: 'ios' | 'android' | 'web';
    sessionFamilyId: string;
  }): Promise<{
    id: string;
    platform: string;
    lastSeenAt: Date;
    version: string;
  }>;
  listForUser(
    userId: string,
    page: number,
    limit: number,
  ): Promise<
    Array<{ id: string; platform: string; lastSeenAt: Date; version: string }>
  >;
  removeForUser(
    userId: string,
    deviceId: string,
    version: string,
  ): Promise<boolean>;
}
