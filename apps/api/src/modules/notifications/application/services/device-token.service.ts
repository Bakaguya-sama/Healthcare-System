import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Types } from 'mongoose';
import { UsersService } from '../../../users/public-api';
import { DEVICE_TOKEN_REPOSITORY } from '../ports/device-token.repository';
import type { DeviceTokenRepository } from '../ports/device-token.repository';
import {
  AUTH_SESSION_ACCESS,
  type AuthSessionAccessPort,
} from '../../../authentication/public-api';

@Injectable()
export class DeviceTokenService {
  constructor(
    @Inject(DEVICE_TOKEN_REPOSITORY)
    private readonly devices: DeviceTokenRepository,
    private readonly users: UsersService,
    @Inject(AUTH_SESSION_ACCESS)
    private readonly sessions: AuthSessionAccessPort,
  ) {}

  async register(
    userId: string,
    input: { token: string; platform: 'ios' | 'android' | 'web'; locale?: 'vi' | 'en' },
    sessionId: string | undefined,
  ) {
    this.assertUser(userId);
    if (!(await this.users.isActiveNotificationRecipient(userId)))
      throw new ForbiddenException('Account cannot receive notifications');
    const sessionFamilyId = sessionId
      ? await this.sessions.getActiveFamily(userId, sessionId)
      : null;
    if (!sessionFamilyId)
      throw new ForbiddenException('An active session is required');
    if (!input.token || input.token.trim().length < 20)
      throw new BadRequestException('Invalid device token');
    const device = await this.devices.register({
      userId,
      token: input.token.trim(),
      platform: input.platform,
      ...(input.locale ? { locale: input.locale } : {}),
      sessionFamilyId,
    });
    return { statusCode: 201, message: 'Device registered', data: device };
  }

  async list(userId: string, page = 1, limit = 20) {
    this.assertUser(userId);
    const rows = await this.devices.listForUser(userId, page, limit);
    return {
      statusCode: 200,
      message: 'Devices retrieved',
      data: rows.slice(0, limit),
      pagination: { page, limit, hasNextPage: rows.length > limit },
    };
  }

  async remove(userId: string, deviceId: string, version: string | undefined) {
    this.assertUser(userId);
    if (!Types.ObjectId.isValid(deviceId))
      throw new BadRequestException('Invalid device ID');
    if (!version || !/^[a-f0-9]{64}$/.test(version))
      throw new BadRequestException('A valid device version is required');
    if (!(await this.devices.removeForUser(userId, deviceId, version)))
      throw new BadRequestException('Device not found or version changed');
    return { statusCode: 200, message: 'Device unregistered' };
  }

  private assertUser(userId: string) {
    if (!Types.ObjectId.isValid(userId))
      throw new BadRequestException('Invalid user ID');
  }
}
