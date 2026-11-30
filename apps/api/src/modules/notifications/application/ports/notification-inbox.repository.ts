import type { ClientSession } from 'mongoose';
import type {
  NotificationCategory,
  NotificationSeverity,
} from '../../domain/entities/notification.entity';

export const NOTIFICATION_INBOX_REPOSITORY = Symbol(
  'NOTIFICATION_INBOX_REPOSITORY',
);

export type CreateInboxNotification = {
  userId: string;
  campaignId?: string;
  severity: NotificationSeverity;
  category: NotificationCategory;
  title: string;
  message: string;
  resourceType?: string;
  resourceId?: string;
  data?: Record<string, unknown>;
  uniqueKey: string;
  pushRequested?: boolean;
};

export type NotificationInboxQuery = {
  page?: number;
  limit?: number;
  sortOrder?: -1 | 1;
  cursor?: string;
  severity?: string;
  unreadOnly?: boolean;
  sortBy?: 'createdAt';
};

export type NotificationReadChange = { read?: boolean };

export interface NotificationInboxRepository {
  create(
    input: CreateInboxNotification,
    session?: ClientSession,
  ): Promise<Record<string, any>>;
  findPage(input: {
    userId: string;
    severity?: string;
    unreadOnly?: boolean;
    cursor?: { createdAt: Date; id: string };
    limit: number;
    skip: number;
  }): Promise<{ items: Record<string, any>[]; total: number }>;
  findOneForUser(
    userId: string,
    notificationId: string,
  ): Promise<Record<string, any> | null>;
  setRead(
    userId: string,
    notificationId: string,
    read: boolean,
  ): Promise<Record<string, any> | null>;
  markAllRead(userId: string): Promise<number>;
  delete(userId: string, notificationId: string): Promise<boolean>;
  countUnread(userId: string): Promise<number>;
  hasUniqueKey(uniqueKey: string): Promise<boolean>;
}
