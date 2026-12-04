import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  Inject,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { UsersService } from '../../../users/public-api';
import { NOTIFICATION_CAMPAIGN_REPOSITORY } from '../ports/notification-campaign.repository';
import type {
  NotificationCampaignRepository,
  CampaignCommand,
} from '../ports/notification-campaign.repository';
import { validateCampaignTarget } from '../../domain/campaign/notification-campaign';
import { NOTIFICATION_CAMPAIGN_MAX_RECIPIENTS } from '../../domain/campaign/notification-campaign';
import type {
  CampaignTargetFilter,
  NotificationCampaignTargetType,
} from '../../domain/campaign/notification-campaign';

const CAMPAIGN_BATCH_SIZE = 100;
const MAX_CAMPAIGN_BATCHES_PER_TICK = 10;

type CampaignDraftInput = {
  title: string;
  message: string;
  severity: string;
  targetType: NotificationCampaignTargetType;
  targetFilter: CampaignTargetFilter;
  pushEnabled: boolean;
};

@Injectable()
export class NotificationCampaignsService {
  constructor(
    @Inject(NOTIFICATION_CAMPAIGN_REPOSITORY)
    private readonly campaigns: NotificationCampaignRepository,
    private readonly users: UsersService,
    private readonly config: ConfigService,
  ) {}

  async createDraft(
    actorId: string,
    idempotencyKey: string | undefined,
    input: CampaignDraftInput,
  ) {
    this.assertEnabled();
    this.assertActorAndKey(actorId, idempotencyKey);
    this.validateContent(input);
    try {
      validateCampaignTarget(input.targetType, input.targetFilter ?? {});
      const campaign = await this.campaigns.createDraft({
        ...this.command(actorId, idempotencyKey!, 'create', input),
        title: input.title.trim(),
        message: input.message.trim(),
        severity: input.severity,
        targetType: input.targetType,
        targetFilter: input.targetFilter ?? {},
        pushEnabled: input.pushEnabled === true,
      });
      return {
        statusCode: 201,
        message: 'Campaign draft created',
        data: await this.toAdminViewWithEstimate(campaign),
      };
    } catch (error) {
      this.mapCommandError(error);
    }
  }

  async updateDraft(
    actorId: string,
    idempotencyKey: string | undefined,
    campaignId: string,
    expectedRevision: number,
    input: CampaignDraftInput,
  ) {
    this.assertEnabled();
    this.assertActorAndKey(actorId, idempotencyKey);
    if (
      !Types.ObjectId.isValid(campaignId) ||
      !Number.isInteger(expectedRevision) ||
      expectedRevision < 1
    )
      throw new BadRequestException('Invalid campaign revision');
    this.validateContent(input);
    try {
      validateCampaignTarget(input.targetType, input.targetFilter ?? {});
      const campaign = await this.campaigns.updateDraft({
        ...this.command(actorId, idempotencyKey!, 'update', {
          campaignId,
          expectedRevision,
          ...input,
        }),
        campaignId,
        expectedRevision,
        title: input.title.trim(),
        message: input.message.trim(),
        severity: input.severity,
        targetType: input.targetType,
        targetFilter: input.targetFilter ?? {},
        pushEnabled: input.pushEnabled === true,
      });
      return {
        statusCode: 200,
        message: 'Campaign draft updated',
        data: await this.toAdminViewWithEstimate(campaign),
      };
    } catch (error) {
      this.mapCommandError(error);
    }
  }

  async schedule(
    actorId: string,
    idempotencyKey: string | undefined,
    campaignId: string,
    input: { scheduledAt: string; expectedRevision: number },
  ) {
    this.assertEnabled();
    this.assertActorAndKey(actorId, idempotencyKey);
    if (
      !Types.ObjectId.isValid(campaignId) ||
      !Number.isInteger(input.expectedRevision) ||
      input.expectedRevision < 1
    )
      throw new BadRequestException('Invalid campaign revision');
    const scheduledAt = new Date(input.scheduledAt);
    if (Number.isNaN(scheduledAt.getTime()))
      throw new BadRequestException('Invalid scheduled time');
    try {
      const campaign = await this.campaigns.schedule({
        ...this.command(actorId, idempotencyKey!, 'schedule', {
          campaignId,
          ...input,
        }),
        campaignId,
        expectedRevision: input.expectedRevision,
        scheduledAt,
      });
      return {
        statusCode: 200,
        message: 'Campaign scheduled',
        data: await this.toAdminViewWithEstimate(campaign),
      };
    } catch (error) {
      this.mapCommandError(error);
    }
  }

  async cancel(
    actorId: string,
    idempotencyKey: string | undefined,
    campaignId: string,
    expectedRevision: number,
  ) {
    this.assertEnabled();
    this.assertActorAndKey(actorId, idempotencyKey);
    if (
      !Types.ObjectId.isValid(campaignId) ||
      !Number.isInteger(expectedRevision) ||
      expectedRevision < 1
    )
      throw new BadRequestException('Invalid campaign revision');
    try {
      const campaign = await this.campaigns.cancel({
        ...this.command(actorId, idempotencyKey!, 'cancel', {
          campaignId,
          expectedRevision,
        }),
        campaignId,
        expectedRevision,
      });
      return {
        statusCode: 200,
        message: 'Campaign cancelled',
        data: await this.toAdminViewWithEstimate(campaign),
      };
    } catch (error) {
      this.mapCommandError(error);
    }
  }

  async list(status?: string, page = 1, limit = 20) {
    this.assertEnabled();
    const allowed = [
      'draft',
      'scheduled',
      'processing',
      'completed',
      'failed',
      'cancelled',
    ];
    if (status && !allowed.includes(status))
      throw new BadRequestException('Invalid campaign status');
    const rows = await this.campaigns.list(status, page, limit);
    const estimateCache = new Map<string, Promise<number>>();
    const data = await Promise.all(
      rows
        .slice(0, limit)
        .map((campaign) => this.toAdminViewWithEstimate(campaign, estimateCache)),
    );
    return {
      statusCode: 200,
      message: 'Campaigns retrieved',
      data,
      pagination: { page, limit, hasNextPage: rows.length > limit },
    };
  }

  async get(campaignId: string) {
    this.assertEnabled();
    if (!Types.ObjectId.isValid(campaignId))
      throw new BadRequestException('Invalid campaign ID');
    const campaign = await this.campaigns.get(campaignId);
    if (!campaign) throw new NotFoundException('Campaign not found');
    return {
      statusCode: 200,
      message: 'Campaign retrieved',
      data: await this.toAdminViewWithEstimate(campaign),
    };
  }

  /** One bounded batch per campaign per tick; persisted cursor is the resume point. */
  async processDueBatch() {
    if (this.config.get<boolean>('NOTIFICATION_CAMPAIGNS_ENABLED') !== true)
      return { processed: 0, disabled: true };
    const candidates = await this.campaigns.findDue(
      MAX_CAMPAIGN_BATCHES_PER_TICK,
    );
    let processed = 0;
    for (let campaign of candidates) {
      if (this.config.get<boolean>('NOTIFICATION_CAMPAIGNS_ENABLED') !== true)
        return { processed, disabled: true };
      if (campaign.status === 'scheduled') {
        const startedAt = new Date();
        const upperBound =
          await this.users.getNotificationAudienceUpperBound(startedAt);
        const started = await this.campaigns.start(
          String(campaign._id),
          startedAt,
          upperBound,
        );
        if (!started) continue;
        campaign = (await this.campaigns.get(String(campaign._id))) ?? campaign;
      }
      if (campaign.status !== 'processing') continue;
      const upper = campaign.audienceUpperBound
        ? {
            createdAt: new Date(campaign.audienceUpperBound.createdAt),
            userId: String(campaign.audienceUpperBound.userId),
          }
        : null;
      if (!upper) {
        if (this.config.get<boolean>('NOTIFICATION_CAMPAIGNS_ENABLED') !== true)
          return { processed, disabled: true };
        try {
          await this.campaigns.commitBatch({
            campaignId: String(campaign._id),
            recipients: [],
            hasMore: false,
            now: new Date(),
          });
        } catch (error) {
          if (!(error instanceof Error && error.message === 'CAMPAIGN_BATCH_CONFLICT'))
            await this.campaigns.recordBatchFailure(String(campaign._id), undefined);
        }
        continue;
      }
      const page = await this.users.findNotificationAudiencePage({
        targetType: campaign.targetType,
        userIds: campaign.targetFilter?.userIds,
        roles: campaign.targetFilter?.roles,
        after: campaign.batchCursor
          ? {
              createdAt: new Date(campaign.batchCursor.createdAt),
              userId: String(campaign.batchCursor.userId),
            }
          : undefined,
        upperBound: upper,
        limit: CAMPAIGN_BATCH_SIZE + 1,
      });
      const recipients = page.slice(0, CAMPAIGN_BATCH_SIZE);
      const hasMore = page.length > CAMPAIGN_BATCH_SIZE;
      const last = recipients.at(-1);
      const nextCursor = last
        ? { createdAt: last.createdAt, userId: last.id }
        : undefined;
      const remaining = Math.max(
        0,
        NOTIFICATION_CAMPAIGN_MAX_RECIPIENTS - campaign.totalRecipients,
      );
      const atCap =
        recipients.length > remaining ||
        (recipients.length === remaining && hasMore);
      const boundedRecipients = atCap
        ? recipients.slice(0, remaining)
        : recipients;
      const boundedLast = boundedRecipients.at(-1);
      const boundedCursor = boundedLast
        ? { createdAt: boundedLast.createdAt, userId: boundedLast.id }
        : nextCursor;
      if (this.config.get<boolean>('NOTIFICATION_CAMPAIGNS_ENABLED') !== true)
        return { processed, disabled: true };
      try {
        await this.campaigns.commitBatch({
          campaignId: String(campaign._id),
          expectedCursor: campaign.batchCursor
            ? {
                createdAt: new Date(campaign.batchCursor.createdAt),
                userId: String(campaign.batchCursor.userId),
              }
            : undefined,
          recipients: boundedRecipients.map((user) => ({
            id: user.id,
            createdAt: user.createdAt,
          })),
          nextCursor: boundedCursor,
          hasMore: atCap ? false : hasMore,
          failedAtCap: atCap,
          now: new Date(),
        });
        processed += boundedRecipients.length;
      } catch (error) {
        if (
          error instanceof Error &&
          error.message === 'CAMPAIGN_BATCH_CONFLICT'
        )
          continue;
        await this.campaigns.recordBatchFailure(
          String(campaign._id),
          campaign.batchCursor
            ? {
                createdAt: new Date(campaign.batchCursor.createdAt),
                userId: String(campaign.batchCursor.userId),
              }
            : undefined,
        );
      }
    }
    return { processed, disabled: false };
  }

  private validateContent(input: CampaignDraftInput) {
    if (
      !input ||
      typeof input.title !== 'string' ||
      !input.title.trim() ||
      input.title.length > 160 ||
      typeof input.message !== 'string' ||
      !input.message.trim() ||
      input.message.length > 1000
    )
      throw new BadRequestException('Invalid campaign content');
    if (!['info', 'success', 'warning', 'critical'].includes(input.severity))
      throw new BadRequestException('Invalid campaign severity');
    if (typeof input.pushEnabled !== 'boolean')
      throw new BadRequestException('pushEnabled must be boolean');
  }

  private async estimateRecipients(
    campaign: Record<string, any>,
    cache?: Map<string, Promise<number>>,
  ): Promise<number | null> {
    if (campaign.status !== 'draft' && campaign.status !== 'scheduled') {
      return null;
    }
    if (typeof this.users?.countNotificationAudience !== 'function') {
      return null;
    }
    const targetType = campaign.targetType as 'all' | 'segment' | 'individual';
    const roles = Array.isArray(campaign.targetFilter?.roles)
      ? [...campaign.targetFilter.roles].map(String).sort()
      : [];
    const userIds = Array.isArray(campaign.targetFilter?.userIds)
      ? [...campaign.targetFilter.userIds].map(String).sort()
      : [];
    const cacheKey = `${targetType}:${roles.join(',')}:${userIds.join(',')}`;
    let pending = cache?.get(cacheKey);
    if (!pending) {
      pending = this.users
        .countNotificationAudience({
          targetType,
          roles: roles as Array<'patient' | 'doctor'>,
          userIds,
        })
        .then((count) => Math.min(count, NOTIFICATION_CAMPAIGN_MAX_RECIPIENTS));
      cache?.set(cacheKey, pending);
    }
    return pending;
  }

  private async toAdminViewWithEstimate(
    campaign: Record<string, any>,
    estimateCache?: Map<string, Promise<number>>,
  ) {
    const estimatedRecipients = await this.estimateRecipients(
      campaign,
      estimateCache,
    );
    return this.toAdminView(campaign, estimatedRecipients);
  }

  private toAdminView(
    campaign: Record<string, any>,
    estimatedRecipients: number | null = null,
  ) {
    return {
      id: String(campaign._id),
      title: campaign.title,
      message: campaign.message,
      severity: campaign.severity,
      targetType: campaign.targetType,
      targetFilter: campaign.targetFilter ?? {},
      pushEnabled: campaign.pushEnabled === true,
      status: campaign.status,
      scheduledAt: campaign.scheduledAt ?? null,
      startedAt: campaign.startedAt ?? null,
      completedAt: campaign.completedAt ?? null,
      totalRecipients: campaign.totalRecipients ?? 0,
      estimatedRecipients,
      stats: campaign.stats ?? { processed: 0, failed: 0 },
      failureReasonCode: campaign.failureReasonCode ?? null,
      revision: campaign.revision,
      createdBy: String(campaign.createdBy),
      createdAt: campaign.createdAt,
      updatedAt: campaign.updatedAt,
    };
  }

  private assertActorAndKey(
    actorId: string,
    key?: string,
  ): asserts key is string {
    if (!Types.ObjectId.isValid(actorId))
      throw new BadRequestException('Invalid actor');
    if (!key || key.trim().length < 8 || key.length > 120)
      throw new BadRequestException('Idempotency-Key is required');
  }

  private command(
    actorId: string,
    key: string,
    operation: CampaignCommand['operation'],
    request: unknown,
  ): CampaignCommand {
    const requestHash = createHash('sha256')
      .update(JSON.stringify(request))
      .digest('hex');
    return { actorId, idempotencyKey: key.trim(), operation, requestHash };
  }

  private assertEnabled() {
    if (this.config.get<boolean>('NOTIFICATION_CAMPAIGNS_ENABLED') !== true)
      throw new ServiceUnavailableException(
        'Notification campaigns are disabled',
      );
  }

  private mapCommandError(error: unknown): never {
    const code = error instanceof Error ? error.message : '';
    if (
      [
        'CAMPAIGN_RECIPIENT_LIMIT',
        'CAMPAIGN_DUPLICATE_RECIPIENT',
        'CAMPAIGN_TARGET_MISMATCH',
        'CAMPAIGN_SEGMENT_REQUIRED',
        'CAMPAIGN_ROLE_NOT_ALLOWED',
      ].includes(code)
    )
      throw new BadRequestException(code);
    if (code === 'CAMPAIGN_NOT_FOUND')
      throw new NotFoundException('Campaign not found');
    if (code === 'CAMPAIGN_SCHEDULE_TOO_SOON')
      throw new BadRequestException('Campaign must be scheduled at least one minute in the future');
    if (code === 'IDEMPOTENCY_KEY_REUSED')
      throw new ConflictException(
        'Idempotency key was already used for another request',
      );
    if (
      code === 'CAMPAIGN_REVISION_CONFLICT' ||
      code === 'CAMPAIGN_STATUS_CONFLICT' ||
      code === 'CAMPAIGN_COMMAND_CONFLICT' ||
      code === 'CAMPAIGN_BATCH_CONFLICT'
    )
      throw new ConflictException(code);
    if (error instanceof Error && error.name === 'ConflictException')
      throw error;
    throw error;
  }
}
