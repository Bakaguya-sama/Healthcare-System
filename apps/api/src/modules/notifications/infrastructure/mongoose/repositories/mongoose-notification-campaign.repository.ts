import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { createHash } from 'node:crypto';
import { ClientSession, Connection, Model, Types } from 'mongoose';
import { OutboxService } from '../../../../../infrastructure/outbox/outbox.service';
import {
  AuditLog,
  AuditLogDocument,
} from '../../../../platform-audit/public-api';
import {
  Notification,
  NotificationDocument,
  NotificationCategory,
  PushDeliveryStatus,
} from '../../../domain/entities/notification.entity';
import {
  NotificationCampaign,
  NotificationCampaignDocument,
} from '../schemas/notification-campaign.schema';
import {
  OutboxEvent,
  OutboxEventDocument,
} from '../../../../../infrastructure/outbox/entities/outbox-event.entity';
import {
  NOTIFICATION_CAMPAIGN_MAX_BATCH_FAILURES,
  type CampaignAudienceUpperBound,
  type CampaignCursor,
} from '../../../domain/campaign/notification-campaign';
import type {
  CampaignCommand,
  NotificationCampaignRepository,
} from '../../../application/ports/notification-campaign.repository';

function keyHash(input: CampaignCommand) {
  return createHash('sha256')
    .update(`${input.actorId}:${input.operation}:${input.idempotencyKey}`)
    .digest('hex');
}

@Injectable()
export class MongooseNotificationCampaignRepository implements NotificationCampaignRepository {
  constructor(
    @InjectModel(NotificationCampaign.name)
    private readonly campaigns: Model<NotificationCampaignDocument>,
    @InjectModel(Notification.name)
    private readonly notifications: Model<NotificationDocument>,
    @InjectModel(AuditLog.name)
    private readonly audits: Model<AuditLogDocument>,
    @InjectModel(OutboxEvent.name)
    private readonly outboxEvents: Model<OutboxEventDocument>,
    private readonly outbox: OutboxService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  async createDraft(
    input: CampaignCommand & {
      title: string;
      message: string;
      severity: string;
      targetType: any;
      targetFilter: any;
      pushEnabled: boolean;
    },
  ) {
    return this.command(
      input,
      'draft',
      async (session) => {
        const campaign = new this.campaigns({
          title: input.title,
          message: input.message,
          severity: input.severity,
          targetType: input.targetType,
          targetFilter: input.targetFilter,
          status: 'draft',
          pushEnabled: input.pushEnabled,
          createdBy: new Types.ObjectId(input.actorId),
          revision: 1,
          totalRecipients: 0,
          stats: { processed: 0, failed: 0 },
        });
        await campaign.save({ session });
        return campaign.toObject();
      },
      { targetType: input.targetType, pushEnabled: input.pushEnabled },
    );
  }

  async updateDraft(
    input: CampaignCommand & {
      campaignId: string;
      expectedRevision: number;
      title: string;
      message: string;
      severity: string;
      targetType: any;
      targetFilter: any;
      pushEnabled: boolean;
    },
  ) {
    return this.command(
      input,
      'draft',
      async (session) => {
        const updated = await this.campaigns
          .findOneAndUpdate(
            {
              _id: new Types.ObjectId(input.campaignId),
              status: 'draft',
              revision: input.expectedRevision,
            },
            {
              $set: {
                title: input.title,
                message: input.message,
                severity: input.severity,
                targetType: input.targetType,
                targetFilter: input.targetFilter,
                pushEnabled: input.pushEnabled,
              },
              $inc: { revision: 1 },
            },
            { returnDocument: 'after', session },
          )
          .lean()
          .exec();
        if (!updated)
          await this.throwCurrentState(
            input.campaignId,
            input.expectedRevision,
            ['draft'],
          );
        return updated!;
      },
      {
        campaignId: input.campaignId,
        expectedRevision: input.expectedRevision,
        targetType: input.targetType,
        pushEnabled: input.pushEnabled,
      },
    );
  }

  async schedule(
    input: CampaignCommand & {
      campaignId: string;
      expectedRevision: number;
      scheduledAt: Date;
    },
  ) {
    return this.command(
      input,
      'scheduled',
      async (session) => {
        if (input.scheduledAt.getTime() < Date.now() + 60_000)
          throw new Error('CAMPAIGN_SCHEDULE_TOO_SOON');
        const updated = await this.campaigns
          .findOneAndUpdate(
            {
              _id: new Types.ObjectId(input.campaignId),
              status: 'draft',
              revision: input.expectedRevision,
            },
            {
              $set: { status: 'scheduled', scheduledAt: input.scheduledAt },
              $inc: { revision: 1 },
            },
            { returnDocument: 'after', session },
          )
          .lean()
          .exec();
        if (!updated)
          await this.throwCurrentState(
            input.campaignId,
            input.expectedRevision,
            ['draft'],
          );
        return updated!;
      },
      {
        campaignId: input.campaignId,
        expectedRevision: input.expectedRevision,
        scheduledAt: input.scheduledAt.toISOString(),
      },
    );
  }

  async cancel(
    input: CampaignCommand & { campaignId: string; expectedRevision: number },
  ) {
    return this.command(
      input,
      'cancelled',
      async (session) => {
        const updated = await this.campaigns
          .findOneAndUpdate(
            {
              _id: new Types.ObjectId(input.campaignId),
              status: { $in: ['draft', 'scheduled'] },
              revision: input.expectedRevision,
            },
            { $set: { status: 'cancelled' }, $inc: { revision: 1 } },
            { returnDocument: 'after', session },
          )
          .lean()
          .exec();
        if (!updated)
          await this.throwCurrentState(
            input.campaignId,
            input.expectedRevision,
            ['draft', 'scheduled'],
          );
        return updated!;
      },
      {
        campaignId: input.campaignId,
        expectedRevision: input.expectedRevision,
      },
    );
  }

  private async command<T extends Record<string, any>>(
    input: CampaignCommand,
    toStatus: string,
    mutate: (session: ClientSession) => Promise<T>,
    auditMetadata: Record<string, unknown>,
  ): Promise<T> {
    const commandId = keyHash(input);
    const requestHash = input.requestHash;
    const eventKey = `notification.campaign.command.${commandId}`;
    const session = await this.connection.startSession();
    let result: T | undefined;
    try {
      await session.withTransaction(async () => {
        const receipt = await this.outboxEvents
          .findOne({ idempotencyKey: eventKey })
          .session(session)
          .lean()
          .exec();
        if (receipt) {
          const payload = receipt.payload as { requestHash?: string };
          if (payload.requestHash !== requestHash)
            throw new Error('IDEMPOTENCY_KEY_REUSED');
          const campaignId = String(receipt.aggregateId);
          const replay = await this.campaigns
            .findById(campaignId)
            .session(session)
            .lean()
            .exec();
          if (!replay)
            throw new Error('CAMPAIGN_COMMAND_RECEIPT_WITHOUT_CAMPAIGN');
          result = replay as unknown as T;
          return;
        }
        const prior =
          input.operation === 'create'
            ? null
            : await this.campaigns
                .findById(
                  (input as CampaignCommand & { campaignId: string })
                    .campaignId,
                )
                .select('status')
                .session(session)
                .lean()
                .exec();
        const campaign = await mutate(session);
        result = campaign;
        const campaignId = new Types.ObjectId(String(campaign._id));
        await this.audits.create(
          [
            {
              domain: 'notification',
              entityType: 'campaign',
              entityId: campaignId,
              action: `campaign_${input.operation}`,
              actorId: new Types.ObjectId(input.actorId),
              fromStatus: prior?.status,
              toStatus,
              metadata: { ...auditMetadata, revision: campaign.revision },
            },
          ],
          { session },
        );
        await this.outbox.enqueue(
          {
            eventType: 'notification.campaign.command.v1',
            aggregateType: 'notification_campaign',
            aggregateId: campaignId,
            idempotencyKey: eventKey,
            payload: {
              actorId: input.actorId,
              operation: input.operation,
              requestHash,
              campaignId: String(campaignId),
            },
          },
          session,
        );
      });
    } catch (error) {
      if ((error as { code?: number })?.code !== 11000) throw error;
      const receipt = await this.outboxEvents
        .findOne({ idempotencyKey: eventKey })
        .lean()
        .exec();
      if (!receipt) throw error;
      const payload = receipt.payload as { requestHash?: string };
      if (payload.requestHash !== requestHash)
        throw new Error('IDEMPOTENCY_KEY_REUSED');
      const replay = await this.campaigns
        .findById(receipt.aggregateId)
        .lean()
        .exec();
      if (replay) result = replay as unknown as T;
    } finally {
      await session.endSession();
    }
    if (!result) throw new Error('CAMPAIGN_COMMAND_FAILED');
    return result;
  }

  async list(status?: string, page = 1, limit = 20) {
    const filter = status ? { status } : {};
    return this.campaigns
      .find(filter)
      .select('-targetFilter.userIds')
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit + 1)
      .lean()
      .exec();
  }

  get(campaignId: string) {
    if (!Types.ObjectId.isValid(campaignId)) return Promise.resolve(null);
    return this.campaigns.findById(campaignId).lean().exec();
  }

  findDue(limit: number) {
    const now = new Date();
    return this.campaigns
      .find({
        $or: [
          {
            status: 'processing',
            $or: [
              { batchRetryAt: { $exists: false } },
              { batchRetryAt: { $lte: now } },
            ],
          },
          { status: 'scheduled', scheduledAt: { $lte: now } },
        ],
      })
      .sort({ scheduledAt: 1, _id: 1 })
      .limit(limit)
      .lean()
      .exec();
  }

  async start(
    campaignId: string,
    startedAt: Date,
    upperBound: CampaignAudienceUpperBound | null,
  ) {
    const session = await this.connection.startSession();
    let started = false;
    try {
      await session.withTransaction(async () => {
        const id = new Types.ObjectId(campaignId);
        const result = await this.campaigns.updateOne(
          { _id: id, status: 'scheduled', scheduledAt: { $lte: startedAt } },
          {
            $set: {
              status: 'processing',
              startedAt,
              ...(upperBound
                ? {
                    audienceUpperBound: {
                      createdAt: upperBound.createdAt,
                      userId: new Types.ObjectId(upperBound.userId),
                    },
                  }
                : {}),
            },
            $inc: { revision: 1 },
          },
          { session },
        );
        if (!result.modifiedCount) return;
        started = true;
        await this.audits.create(
          [
            {
              domain: 'notification',
              entityType: 'campaign',
              entityId: id,
              action: 'campaign_processing_started',
              toStatus: 'processing',
              metadata: {
                startedAt,
                hasAudienceUpperBound: Boolean(upperBound),
              },
            },
          ],
          { session },
        );
      });
    } finally {
      await session.endSession();
    }
    return started;
  }

  async commitBatch(input: {
    campaignId: string;
    expectedCursor?: CampaignCursor;
    recipients: Array<{ id: string; createdAt: Date }>;
    nextCursor?: CampaignCursor;
    hasMore: boolean;
    failedAtCap?: boolean;
    now: Date;
  }) {
    const session = await this.connection.startSession();
    let committed = false;
    try {
      await session.withTransaction(async () => {
        const cursorFilter = input.expectedCursor
          ? {
              'batchCursor.createdAt': input.expectedCursor.createdAt,
              'batchCursor.userId': input.expectedCursor.userId,
            }
          : { batchCursor: { $exists: false } };
        const updateResult = await this.campaigns.updateOne(
          {
            _id: new Types.ObjectId(input.campaignId),
            status: 'processing',
            ...cursorFilter,
          },
          {
            $inc: {
              totalRecipients: input.recipients.length,
              'stats.processed': input.recipients.length,
              revision: 1,
            },
            $set: {
              ...(input.nextCursor ? { batchCursor: input.nextCursor } : {}),
              batchAttemptCount: 0,
              ...(!input.hasMore
                ? {
                    status: input.failedAtCap ? 'failed' : 'completed',
                    completedAt: input.now,
                    ...(input.failedAtCap
                      ? { failureReasonCode: 'RECIPIENT_LIMIT_REACHED' }
                      : {}),
                  }
                : {}),
            },
            $unset: { batchAttemptCursor: '', batchRetryAt: '' },
          },
          { session },
        );
        if (updateResult.modifiedCount !== 1)
          throw new Error('CAMPAIGN_BATCH_CONFLICT');
        const campaign = await this.campaigns
          .findById(input.campaignId)
          .select('title message severity pushEnabled')
          .session(session)
          .lean()
          .exec();
        if (!campaign) throw new Error('CAMPAIGN_NOT_FOUND');
        for (const recipient of input.recipients) {
          const [notification] = await this.notifications.create(
            [
              {
                userId: new Types.ObjectId(recipient.id),
                campaignId: new Types.ObjectId(input.campaignId),
                severity: campaign.severity,
                category: NotificationCategory.CAMPAIGN,
                title: campaign.title,
                message: campaign.message,
                isRead: false,
                uniqueKey: `campaign:${input.campaignId}:user:${recipient.id}`,
                delivery: {
                  push: {
                    status: campaign.pushEnabled
                      ? PushDeliveryStatus.PENDING
                      : PushDeliveryStatus.NOT_REQUESTED,
                  },
                },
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
                userId: recipient.id,
                notificationId: String(notification._id),
                category: NotificationCategory.CAMPAIGN,
                action: 'send',
              },
            },
            session,
          );
          if (campaign.pushEnabled)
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
        if (!input.hasMore)
          await this.audits.create(
            [
              {
                domain: 'notification',
                entityType: 'campaign',
                entityId: new Types.ObjectId(input.campaignId),
                action: input.failedAtCap
                  ? 'campaign_failed_recipient_limit'
                  : 'campaign_completed',
                fromStatus: 'processing',
                toStatus: input.failedAtCap ? 'failed' : 'completed',
                metadata: {
                  recipientCountInFinalBatch: input.recipients.length,
                  failureReasonCode: input.failedAtCap
                    ? 'RECIPIENT_LIMIT_REACHED'
                    : undefined,
                },
              },
            ],
            { session },
          );
        committed = true;
      });
    } finally {
      await session.endSession();
    }
    return committed;
  }

  async recordBatchFailure(
    campaignId: string,
    expectedCursor?: CampaignCursor,
  ): Promise<'retry' | 'failed' | 'stale'> {
    const cursor: Record<string, unknown> = expectedCursor
      ? {
          'batchCursor.createdAt': expectedCursor.createdAt,
          'batchCursor.userId': expectedCursor.userId,
        }
      : { batchCursor: { $exists: false } };
    const cursorKey = expectedCursor
      ? `${expectedCursor.createdAt.toISOString()}:${expectedCursor.userId}`
      : 'start';
    const session = await this.connection.startSession();
    let outcome: 'retry' | 'failed' | 'stale' = 'stale';
    try {
      await session.withTransaction(async () => {
        const failureFilter: Record<string, unknown> = {
          _id: new Types.ObjectId(campaignId),
          status: 'processing',
          ...cursor,
        };
        const row = await this.campaigns
          .findOneAndUpdate(
            failureFilter as any,
            [
              {
                $set: {
                  batchAttemptCount: {
                    $cond: [
                      { $eq: ['$batchAttemptCursor', cursorKey] },
                      { $add: [{ $ifNull: ['$batchAttemptCount', 0] }, 1] },
                      1,
                    ],
                  },
                  batchAttemptCursor: cursorKey,
                },
              },
            ],
            { returnDocument: 'after', session },
          )
          .select('batchAttemptCount')
          .lean()
          .exec();
        if (!row) return;
        if (row.batchAttemptCount < NOTIFICATION_CAMPAIGN_MAX_BATCH_FAILURES) {
          outcome = 'retry';
          const delayMs = Math.min(
            5 * 60_000,
            1_000 * 2 ** Math.max(0, row.batchAttemptCount - 1),
          );
          await this.campaigns.updateOne(
            {
              _id: new Types.ObjectId(campaignId),
              status: 'processing',
              ...cursor,
            },
            { $set: { batchRetryAt: new Date(Date.now() + delayMs) } },
            { session },
          );
          return;
        }
        const exhaustFilter: Record<string, unknown> = {
          _id: new Types.ObjectId(campaignId),
          status: 'processing',
          ...cursor,
          batchAttemptCursor: cursorKey,
          batchAttemptCount: { $gte: NOTIFICATION_CAMPAIGN_MAX_BATCH_FAILURES },
        };
        const updated = await this.campaigns.updateOne(
          exhaustFilter as any,
          {
            $set: {
              status: 'failed',
              completedAt: new Date(),
              failureReasonCode: 'BATCH_RETRIES_EXHAUSTED',
            },
            $inc: { revision: 1 },
          },
          { session },
        );
        if (updated.modifiedCount) {
          outcome = 'failed';
          await this.audits.create(
            [
              {
                domain: 'notification',
                entityType: 'campaign',
                entityId: new Types.ObjectId(campaignId),
                action: 'campaign_failed_batch_retries',
                fromStatus: 'processing',
                toStatus: 'failed',
                metadata: { failureReasonCode: 'BATCH_RETRIES_EXHAUSTED' },
              },
            ],
            { session },
          );
        }
      });
    } finally {
      await session.endSession();
    }
    return outcome;
  }

  private async throwCurrentState(
    campaignId: string,
    expectedRevision: number,
    allowedStatuses: string[],
  ): Promise<never> {
    const current = await this.campaigns
      .findById(campaignId)
      .select('status revision')
      .lean()
      .exec();
    if (!current) throw new Error('CAMPAIGN_NOT_FOUND');
    if (current.revision !== expectedRevision)
      throw new Error('CAMPAIGN_REVISION_CONFLICT');
    if (!allowedStatuses.includes(current.status))
      throw new Error('CAMPAIGN_STATUS_CONFLICT');
    throw new Error('CAMPAIGN_COMMAND_CONFLICT');
  }
}
