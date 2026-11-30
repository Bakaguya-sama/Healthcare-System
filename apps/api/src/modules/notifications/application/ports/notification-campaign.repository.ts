import type {
  CampaignAudienceUpperBound,
  CampaignCursor,
  CampaignTargetFilter,
  NotificationCampaignTargetType,
} from '../../domain/campaign/notification-campaign';

export const NOTIFICATION_CAMPAIGN_REPOSITORY = Symbol(
  'NOTIFICATION_CAMPAIGN_REPOSITORY',
);

export type CampaignCommand = {
  actorId: string;
  idempotencyKey: string;
  operation: 'create' | 'update' | 'schedule' | 'cancel';
  requestHash: string;
};

export interface NotificationCampaignRepository {
  createDraft(
    input: CampaignCommand & {
      title: string;
      message: string;
      severity: string;
      targetType: NotificationCampaignTargetType;
      targetFilter: CampaignTargetFilter;
      pushEnabled: boolean;
    },
  ): Promise<Record<string, any>>;
  updateDraft(
    input: CampaignCommand & {
      campaignId: string;
      expectedRevision: number;
      title: string;
      message: string;
      severity: string;
      targetType: NotificationCampaignTargetType;
      targetFilter: CampaignTargetFilter;
      pushEnabled: boolean;
    },
  ): Promise<Record<string, any>>;
  schedule(
    input: CampaignCommand & {
      campaignId: string;
      expectedRevision: number;
      scheduledAt: Date;
    },
  ): Promise<Record<string, any>>;
  cancel(
    input: CampaignCommand & { campaignId: string; expectedRevision: number },
  ): Promise<Record<string, any>>;
  list(status?: string, page?: number, limit?: number): Promise<Record<string, any>[]>;
  get(campaignId: string): Promise<Record<string, any> | null>;
  findDue(limit: number): Promise<Record<string, any>[]>;
  start(
    campaignId: string,
    startedAt: Date,
    upperBound: CampaignAudienceUpperBound | null,
  ): Promise<boolean>;
  commitBatch(input: {
    campaignId: string;
    expectedCursor?: CampaignCursor;
    recipients: Array<{ id: string; createdAt: Date }>;
    nextCursor?: CampaignCursor;
    hasMore: boolean;
    failedAtCap?: boolean;
    now: Date;
  }): Promise<boolean>;
  recordBatchFailure(
    campaignId: string,
    expectedCursor: CampaignCursor | undefined,
  ): Promise<'retry' | 'failed' | 'stale'>;
}
