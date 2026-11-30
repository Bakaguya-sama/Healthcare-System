import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Types } from 'mongoose';
import {
  decodeCursor,
  encodeCursor,
  InvalidCursorError,
} from '../../../../common/pagination';
import type {
  CreateInboxNotification,
  NotificationInboxQuery,
  NotificationReadChange,
  NotificationInboxRepository,
} from '../ports/notification-inbox.repository';
import { NOTIFICATION_INBOX_REPOSITORY } from '../ports/notification-inbox.repository';
import { Inject } from '@nestjs/common';
import type { ClientSession } from 'mongoose';

@Injectable()
export class NotificationsService {
  constructor(
    @Inject(NOTIFICATION_INBOX_REPOSITORY)
    private readonly inbox: NotificationInboxRepository,
  ) {}

  /** Internal application command. It is deliberately not exposed as a user-facing POST endpoint. */
  async create(
    input: CreateInboxNotification,
    transactionSession?: ClientSession,
  ) {
    if (!Types.ObjectId.isValid(input.userId))
      throw new BadRequestException('Invalid notification recipient');
    if (!input.uniqueKey?.trim() || input.uniqueKey.length > 180)
      throw new BadRequestException('Invalid notification key');
    const notification = await this.inbox.create(input, transactionSession);
    return {
      statusCode: 201,
      message: 'Notification created',
      data: notification,
    };
  }

  async findAll(userId: string, query: NotificationInboxQuery) {
    this.assertUserId(userId);
    let cursor: { createdAt: Date; id: string } | undefined;
    if (query.cursor) {
      try {
        const decoded = decodeCursor(query.cursor);
        const createdAt = new Date(decoded.sortValue);
        if (
          !Types.ObjectId.isValid(decoded.id) ||
          Number.isNaN(createdAt.getTime())
        )
          throw new InvalidCursorError();
        cursor = { createdAt, id: decoded.id };
      } catch {
        throw new BadRequestException('Invalid notification cursor');
      }
    }
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.max(1, Math.min(100, query.limit ?? 20));
    const result = await this.inbox.findPage({
      userId,
      severity: query.severity,
      unreadOnly: query.unreadOnly,
      cursor,
      limit,
      skip: cursor ? 0 : (page - 1) * limit,
    });
    const hasNextPage = result.items.length > limit;
    const items = hasNextPage ? result.items.slice(0, limit) : result.items;
    const last = items.at(-1);
    return {
      statusCode: 200,
      message: 'Notifications retrieved',
      data: {
        notifications: items,
        hasNextPage,
        nextCursor:
          hasNextPage && last?._id && last.createdAt
            ? encodeCursor({
                sortValue: new Date(last.createdAt).toISOString(),
                id: String(last._id),
              })
            : null,
        pagination: {
          total: result.total,
          page,
          limit,
          totalPages: Math.ceil(result.total / limit),
        },
      },
    };
  }

  async findOne(userId: string, notificationId: string) {
    this.assertIds(userId, notificationId);
    const current = await this.inbox.findOneForUser(userId, notificationId);
    if (!current) throw new NotFoundException('Notification not found');
    const notification = current.isRead
      ? current
      : ((await this.inbox.setRead(userId, notificationId, true)) ?? current);
    return {
      statusCode: 200,
      message: 'Notification retrieved',
      data: notification,
    };
  }

  async update(
    userId: string,
    notificationId: string,
    dto: NotificationReadChange,
  ) {
    this.assertIds(userId, notificationId);
    if (dto.read === undefined)
      throw new BadRequestException('No notification change was provided');
    const notification = await this.inbox.setRead(
      userId,
      notificationId,
      dto.read,
    );
    if (!notification) throw new NotFoundException('Notification not found');
    return {
      statusCode: 200,
      message: 'Notification updated',
      data: notification,
    };
  }

  async markAllAsRead(userId: string) {
    this.assertUserId(userId);
    const modifiedCount = await this.inbox.markAllRead(userId);
    return {
      statusCode: 200,
      message: 'Notifications marked as read',
      data: { modifiedCount },
    };
  }

  async markAsRead(userId: string, notificationId: string) {
    const result = await this.update(userId, notificationId, { read: true });
    return { ...result, message: 'Notification marked as read' };
  }

  async delete(userId: string, notificationId: string) {
    this.assertIds(userId, notificationId);
    if (!(await this.inbox.delete(userId, notificationId)))
      throw new NotFoundException('Notification not found');
    return { statusCode: 200, message: 'Notification deleted' };
  }

  async countUnread(userId: string) {
    this.assertUserId(userId);
    const unreadCount = await this.inbox.countUnread(userId);
    return {
      statusCode: 200,
      message: 'Unread count retrieved',
      data: { unreadCount },
    };
  }

  hasIdempotencyKey(uniqueKey: string) {
    return this.inbox.hasUniqueKey(uniqueKey);
  }

  private assertUserId(userId: string) {
    if (!Types.ObjectId.isValid(userId))
      throw new BadRequestException('Invalid user ID');
  }

  private assertIds(userId: string, notificationId: string) {
    this.assertUserId(userId);
    if (!Types.ObjectId.isValid(notificationId))
      throw new BadRequestException('Invalid notification ID');
  }
}
