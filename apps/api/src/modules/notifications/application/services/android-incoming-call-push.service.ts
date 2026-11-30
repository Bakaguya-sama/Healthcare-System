import { Inject, Injectable } from '@nestjs/common';
import {
  AUTH_SESSION_ACCESS,
  type AuthSessionAccessPort,
} from '../../../authentication/public-api';
import {
  ANDROID_CALL_DEVICES,
  ANDROID_CALL_PUSH_PROVIDER,
  InvalidPushTokenError,
  type AndroidCallDevices,
  type AndroidCallPushProvider,
} from '../ports/notification-push.port';

@Injectable()
export class AndroidIncomingCallPush {
  constructor(
    @Inject(ANDROID_CALL_DEVICES) private readonly devices: AndroidCallDevices,
    @Inject(ANDROID_CALL_PUSH_PROVIDER)
    private readonly provider: AndroidCallPushProvider,
    @Inject(AUTH_SESSION_ACCESS)
    private readonly sessions: AuthSessionAccessPort,
  ) {}

  async send(
    userId: string,
    data: Record<string, string>,
    expiresAt: Date,
    isCurrent: () => Promise<boolean>,
    priority: 'high' | 'normal' = 'high',
  ) {
    let retry = false;
    for (const device of await this.devices.listAndroidDevices(userId)) {
      if (Date.now() >= expiresAt.getTime()) break;
      if (
        !device.sessionFamilyId ||
        !(await this.sessions.isActiveFamily(userId, device.sessionFamilyId))
      )
        continue;
      if (!(await isCurrent())) break;
      if (
        !(await this.devices.isDeviceStillOwned(
          device.id,
          userId,
          device.token,
        ))
      )
        continue;
      try {
        await this.provider.sendIncomingCall(
          device.token,
          data,
          expiresAt,
          priority,
        );
      } catch (error) {
        if (error instanceof InvalidPushTokenError) {
          await this.devices.removeInvalidDevice(
            device.id,
            userId,
            device.token,
          );
        } else {
          retry = true;
        }
      }
    }
    if (retry && Date.now() < expiresAt.getTime())
      throw new Error('CALL_PUSH_RETRY');
  }
}
