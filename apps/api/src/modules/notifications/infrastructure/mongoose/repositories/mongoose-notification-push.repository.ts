import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Connection, Model, Types } from 'mongoose';
import { UserDevice, UserDeviceDocument } from '../schemas/user-device.schema';
import {
  Notification,
  NotificationDocument,
  NotificationCategory,
  PushDeliveryStatus,
} from '../../../domain/entities/notification.entity';
import type { NotificationPushRepository } from '../../../application/ports/notification-push.port';

@Injectable()
export class MongooseNotificationPushRepository implements NotificationPushRepository {
  constructor(
    @InjectModel(Notification.name)
    private readonly notifications: Model<NotificationDocument>,
    @InjectModel(UserDevice.name)
    private readonly devices: Model<UserDeviceDocument>,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  async getNotification(notificationId: string) {
    if (!Types.ObjectId.isValid(notificationId)) return null;
    const row = await this.notifications
      .findById(notificationId)
      .select('_id userId category delivery')
      .lean()
      .exec();
    if (!row) return null;
    return {
      id: String(row._id),
      userId: String(row.userId),
      category: row.category as NotificationCategory,
      acceptedDeviceIds: row.delivery?.push?.acceptedDeviceIds ?? [],
      invalidDeviceIds: row.delivery?.push?.invalidDeviceIds ?? [],
    };
  }

  async listDevices(userId: string) {
    const rows = await this.devices
      .find({ userId: new Types.ObjectId(userId) })
      .select('_id userId locale +tokenCiphertext +sessionFamilyId')
      .lean()
      .exec();
    return rows.map((row) => ({
      id: String(row._id),
      userId: String(row.userId),
      token: row.tokenCiphertext,
      ...(row.locale === 'vi' || row.locale === 'en'
        ? { locale: row.locale }
        : {}),
      sessionFamilyId: row.sessionFamilyId,
    }));
  }

  async listAndroidDevices(userId: string) {
    const rows = await this.devices
      .find({ userId: new Types.ObjectId(userId), platform: 'android' })
      .select('_id +tokenCiphertext +sessionFamilyId')
      .lean()
      .exec();
    return rows.map((row) => ({
      id: String(row._id),
      token: row.tokenCiphertext,
      sessionFamilyId: row.sessionFamilyId,
    }));
  }

  async removeInvalidDevice(deviceId: string, userId: string, token: string) {
    await this.devices.deleteOne({
      _id: new Types.ObjectId(deviceId),
      userId: new Types.ObjectId(userId),
      platform: 'android',
      tokenCiphertext: token,
    });
  }

  async isDeviceStillOwned(deviceId: string, userId: string, token: string) {
    if (!Types.ObjectId.isValid(deviceId) || !Types.ObjectId.isValid(userId))
      return false;
    return Boolean(
      await this.devices.exists({
        _id: new Types.ObjectId(deviceId),
        userId: new Types.ObjectId(userId),
        tokenCiphertext: token,
      }),
    );
  }

  async markDeviceAccepted(notificationId: string, deviceId: string) {
    await this.notifications.updateOne(
      { _id: new Types.ObjectId(notificationId) },
      { $addToSet: { 'delivery.push.acceptedDeviceIds': deviceId } },
    );
  }

  async markDeviceInvalidAndRemove(
    deviceId: string,
    userId: string,
    token: string,
    notificationId: string,
  ) {
    const session = await this.connection.startSession();
    try {
      await session.withTransaction(async () => {
        await this.notifications.updateOne(
          { _id: new Types.ObjectId(notificationId) },
          { $addToSet: { 'delivery.push.invalidDeviceIds': deviceId } },
          { session },
        );
        await this.devices.deleteOne(
          {
            _id: new Types.ObjectId(deviceId),
            userId: new Types.ObjectId(userId),
            tokenCiphertext: token,
          },
          { session },
        );
      });
    } finally {
      await session.endSession();
    }
  }

  async setDeliveryStatus(
    notificationId: string,
    status: PushDeliveryStatus,
    attemptedAt: Date,
    acceptedAt?: Date,
  ) {
    await this.notifications.updateOne(
      { _id: new Types.ObjectId(notificationId) },
      {
        $set: {
          'delivery.push.status': status,
          'delivery.push.attemptedAt': attemptedAt,
          ...(acceptedAt ? { 'delivery.push.acceptedAt': acceptedAt } : {}),
        },
      },
    );
  }
}
