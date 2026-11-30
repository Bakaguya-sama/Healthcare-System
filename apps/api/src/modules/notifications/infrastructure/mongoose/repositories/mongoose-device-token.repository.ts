import {
  encryptPushToken,
  pushTokenHash,
  pushDeviceVersion,
} from '../../../../../infrastructure/notification/push-token.crypto';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { UserDevice, UserDeviceDocument } from '../schemas/user-device.schema';
import type { DeviceTokenRepository } from '../../../application/ports/device-token.repository';

@Injectable()
export class MongooseDeviceTokenRepository implements DeviceTokenRepository {
  constructor(
    @InjectModel(UserDevice.name)
    private readonly model: Model<UserDeviceDocument>,
  ) {}

  async register(input: {
    userId: string;
    token: string;
    platform: 'ios' | 'android' | 'web';
    sessionFamilyId?: string;
  }) {
    const now = new Date();
    const tokenHash = pushTokenHash(input.token);
    const tokenCiphertext = encryptPushToken(input.token);
    let device;
    try {
      device = await this.model
        .findOneAndUpdate(
          { tokenHash },
          {
            $set: {
              userId: new Types.ObjectId(input.userId),
              platform: input.platform,
              lastSeenAt: now,
              tokenCiphertext,
              sessionFamilyId: input.sessionFamilyId,
            },
          },
          { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
        )
        .select('_id platform lastSeenAt +tokenCiphertext')
        .lean()
        .exec();
    } catch (error) {
      if ((error as { code?: number })?.code !== 11000) throw error;
      device = await this.model
        .findOneAndUpdate(
          { tokenHash },
          {
            $set: {
              userId: new Types.ObjectId(input.userId),
              platform: input.platform,
              lastSeenAt: now,
              tokenCiphertext,
              sessionFamilyId: input.sessionFamilyId,
            },
          },
          { returnDocument: 'after' },
        )
        .select('_id platform lastSeenAt +tokenCiphertext')
        .lean()
        .exec();
    }
    if (!device) throw new Error('DEVICE_TOKEN_REGISTER_FAILED');
    return {
      id: String(device._id),
      platform: device.platform,
      lastSeenAt: device.lastSeenAt,
      version: pushDeviceVersion(device.tokenCiphertext),
    };
  }

  async listForUser(userId: string, page = 1, limit = 20) {
    const rows = await this.model
      .find({ userId: new Types.ObjectId(userId) })
      .select('_id platform lastSeenAt +tokenCiphertext')
      .sort({ lastSeenAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit + 1)
      .lean()
      .exec();
    return rows.map((row) => ({
      id: String(row._id),
      platform: row.platform,
      lastSeenAt: row.lastSeenAt,
      version: pushDeviceVersion(row.tokenCiphertext),
    }));
  }

  async removeForUser(userId: string, deviceId: string, version: string) {
    const current = await this.model.findOne({
      _id: new Types.ObjectId(deviceId), userId: new Types.ObjectId(userId),
    }).select('+tokenCiphertext').lean().exec();
    if (!current || pushDeviceVersion(current.tokenCiphertext) !== version) return false;
    const result = await this.model.deleteOne({
      _id: new Types.ObjectId(deviceId),
      userId: new Types.ObjectId(userId),
      tokenCiphertext: current.tokenCiphertext,
    });
    return result.deletedCount === 1;
  }
}
