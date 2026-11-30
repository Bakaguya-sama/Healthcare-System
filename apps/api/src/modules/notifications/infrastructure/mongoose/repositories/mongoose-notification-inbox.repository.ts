import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ClientSession, Connection, Model, Types } from 'mongoose';
import { OutboxService } from '../../../../../infrastructure/outbox/outbox.service';
import {
  Notification,
  NotificationDocument,
} from '../../../domain/entities/notification.entity';
import type {
  CreateInboxNotification,
  NotificationInboxRepository,
} from '../../../application/ports/notification-inbox.repository';

const READ_FIELDS = [
  '_id',
  'userId',
  'campaignId',
  'severity',
  'category',
  'title',
  'message',
  'resourceType',
  'resourceId',
  'data',
  'isRead',
  'readAt',
  'createdAt',
  'updatedAt',
  'delivery.push.status',
  'delivery.push.attemptedAt',
  'delivery.push.acceptedAt',
  'delivery.push.errorCode',
  'delivery.email.status',
  'delivery.email.attemptedAt',
  'delivery.email.acceptedAt',
  'delivery.email.errorCode',
].join(' ');

@Injectable()
export class MongooseNotificationInboxRepository implements NotificationInboxRepository {
  constructor(
    @InjectModel(Notification.name)
    private readonly model: Model<NotificationDocument>,
    private readonly outbox: OutboxService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  async create(
    input: CreateInboxNotification,
    existingSession?: ClientSession,
  ) {
    if (!Types.ObjectId.isValid(input.userId))
      throw new Error('INVALID_NOTIFICATION_RECIPIENT');
    const createWithSession = async (session: ClientSession) => {
      const existing = await this.model
        .findOne({ uniqueKey: input.uniqueKey })
        .session(session)
        .lean()
        .exec();
      if (existing) return existing;
      const [notification] = await this.model.create(
        [
          {
            userId: new Types.ObjectId(input.userId),
            campaignId: input.campaignId
              ? new Types.ObjectId(input.campaignId)
              : null,
            severity: input.severity,
            category: input.category,
            title: input.title,
            message: input.message,
            resourceType: input.resourceType,
            resourceId: input.resourceId,
            data: input.data,
            delivery: {
              push: {
                status: input.pushRequested ? 'pending' : 'not_requested',
              },
            },
            uniqueKey: input.uniqueKey,
            isRead: false,
          },
        ],
        { session },
      );
      await this.outbox.enqueue(
        {
          eventType: 'notification.created',
          aggregateType: 'notification',
          aggregateId: notification._id,
          idempotencyKey: `notification.created.${notification._id}`,
          payload: {
            userId: input.userId,
            notificationId: String(notification._id),
            category: input.category,
            pushRequested: input.pushRequested === true,
            action: 'send',
          },
        },
        session,
      );
      if (input.pushRequested) {
        await this.outbox.enqueue(
          {
            eventType: 'notification.push.requested.v1',
            aggregateType: 'notification',
            aggregateId: notification._id,
            idempotencyKey: `notification.push.${notification._id}`,
            payload: {
              notificationId: String(notification._id),
              pushRequested: true,
            },
          },
          session,
        );
      }
      return notification.toObject();
    };

    if (existingSession) return createWithSession(existingSession);
    const session = await this.connection.startSession();
    let result: Record<string, any> | undefined;
    try {
      await session.withTransaction(async () => {
        result = await createWithSession(session);
      });
    } catch (error) {
      if ((error as { code?: number })?.code !== 11000) throw error;
      result =
        (await this.model
          .findOne({ uniqueKey: input.uniqueKey })
          .select(READ_FIELDS)
          .lean()
          .exec()) ?? undefined;
      if (!result) throw error;
    } finally {
      await session.endSession();
    }
    if (!result) throw new Error('NOTIFICATION_CREATE_FAILED');
    return result;
  }

  async findPage(input: {
    userId: string;
    severity?: string;
    unreadOnly?: boolean;
    cursor?: { createdAt: Date; id: string };
    limit: number;
    skip: number;
  }) {
    const userObjectId = new Types.ObjectId(input.userId);
    const filter: Record<string, any> = { userId: userObjectId };
    if (input.severity) filter.severity = input.severity;
    if (input.unreadOnly) filter.isRead = false;
    if (input.cursor)
      filter.$or = [
        { createdAt: { $lt: input.cursor.createdAt } },
        {
          createdAt: input.cursor.createdAt,
          _id: { $lt: new Types.ObjectId(input.cursor.id) },
        },
      ];
    const [items, total] = await Promise.all([
      this.model
        .find(filter)
        .select(READ_FIELDS)
        .sort({ createdAt: -1, _id: -1 })
        .skip(input.skip)
        .limit(input.limit + 1)
        .lean()
        .exec(),
      this.model.countDocuments({
        userId: userObjectId,
        ...(input.severity ? { severity: input.severity } : {}),
        ...(input.unreadOnly ? { isRead: false } : {}),
      }),
    ]);
    return { items, total };
  }

  async findOneForUser(userId: string, notificationId: string) {
    return this.model
      .findOne({
        _id: new Types.ObjectId(notificationId),
        userId: new Types.ObjectId(userId),
      })
      .select(READ_FIELDS)
      .lean()
      .exec();
  }

  async setRead(userId: string, notificationId: string, read: boolean) {
    const session = await this.connection.startSession();
    let result: Record<string, any> | null = null;
    try {
      await session.withTransaction(async () => {
        const updated = await this.model
          .findOneAndUpdate(
            {
              _id: new Types.ObjectId(notificationId),
              userId: new Types.ObjectId(userId),
            },
            { $set: { isRead: read, readAt: read ? new Date() : null } },
            { new: true, session },
          )
          .select(READ_FIELDS)
          .lean()
          .exec();
        if (!updated) return;
        result = updated;
        await this.outbox.enqueue(
          {
            eventType: 'notification.realtime',
            aggregateType: 'notification',
            aggregateId: new Types.ObjectId(notificationId),
            idempotencyKey: `notification.read.${notificationId}.${String(updated.updatedAt ?? Date.now())}`,
            payload: { userId, notificationId, action: 'mark_read' },
          },
          session,
        );
      });
    } finally {
      await session.endSession();
    }
    return result;
  }

  async markAllRead(userId: string) {
    const session = await this.connection.startSession();
    let modified = 0;
    try {
      await session.withTransaction(async () => {
        const result = await this.model.updateMany(
          { userId: new Types.ObjectId(userId), isRead: false },
          { $set: { isRead: true, readAt: new Date() } },
          { session },
        );
        modified = result.modifiedCount;
        if (modified)
          await this.outbox.enqueue(
            {
              eventType: 'notification.realtime',
              aggregateType: 'notification',
              aggregateId: new Types.ObjectId(userId),
              idempotencyKey: `notification.read-all.${userId}.${Date.now()}`,
              payload: { userId, action: 'mark_all_read' },
            },
            session,
          );
      });
    } finally {
      await session.endSession();
    }
    return modified;
  }

  async delete(userId: string, notificationId: string) {
    const session = await this.connection.startSession();
    let deleted = false;
    try {
      await session.withTransaction(async () => {
        const result = await this.model.deleteOne(
          {
            _id: new Types.ObjectId(notificationId),
            userId: new Types.ObjectId(userId),
          },
          { session },
        );
        deleted = result.deletedCount === 1;
        if (deleted)
          await this.outbox.enqueue(
            {
              eventType: 'notification.realtime',
              aggregateType: 'notification',
              aggregateId: new Types.ObjectId(notificationId),
              idempotencyKey: `notification.deleted.${notificationId}.${Date.now()}`,
              payload: { userId, notificationId, action: 'deleted' },
            },
            session,
          );
      });
    } finally {
      await session.endSession();
    }
    return deleted;
  }

  countUnread(userId: string) {
    return this.model.countDocuments({
      userId: new Types.ObjectId(userId),
      isRead: false,
    });
  }
  async hasUniqueKey(uniqueKey: string) {
    return Boolean(await this.model.exists({ uniqueKey }));
  }
}
