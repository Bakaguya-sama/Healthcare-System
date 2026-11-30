export type NotificationCampaignStatus =
  | 'draft'
  | 'scheduled'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type NotificationCampaignTargetType = 'individual' | 'segment' | 'all';
export type CampaignRole = 'patient' | 'doctor';
export const NOTIFICATION_CAMPAIGN_MAX_RECIPIENTS = 50_000;
export const NOTIFICATION_CAMPAIGN_MAX_BATCH_FAILURES = 8;

export type CampaignTargetFilter = {
  userIds?: string[];
  roles?: CampaignRole[];
};

export type CampaignCursor = { createdAt: Date; userId: string };
export type CampaignAudienceUpperBound = { createdAt: Date; userId: string };

export function validateCampaignTarget(
  targetType: NotificationCampaignTargetType,
  targetFilter: CampaignTargetFilter,
) {
  if (targetType === 'individual') {
    if (!targetFilter.userIds?.length || targetFilter.userIds.length > 500)
      throw new Error('CAMPAIGN_RECIPIENT_LIMIT');
    if (new Set(targetFilter.userIds).size !== targetFilter.userIds.length)
      throw new Error('CAMPAIGN_DUPLICATE_RECIPIENT');
    if (targetFilter.roles?.length) throw new Error('CAMPAIGN_TARGET_MISMATCH');
    return;
  }
  if (targetFilter.userIds?.length) throw new Error('CAMPAIGN_TARGET_MISMATCH');
  if (targetType === 'all' && targetFilter.roles?.length)
    throw new Error('CAMPAIGN_TARGET_MISMATCH');
  if (targetType === 'segment') {
    if (!targetFilter.roles?.length)
      throw new Error('CAMPAIGN_SEGMENT_REQUIRED');
    if (
      targetFilter.roles.some((role) => !['patient', 'doctor'].includes(role))
    )
      throw new Error('CAMPAIGN_ROLE_NOT_ALLOWED');
  }
}

export function canEditCampaign(status: NotificationCampaignStatus) {
  return status === 'draft';
}

export function canCancelCampaign(status: NotificationCampaignStatus) {
  return status === 'draft' || status === 'scheduled';
}

export function mayProcessCampaign(status: NotificationCampaignStatus) {
  return status === 'scheduled' || status === 'processing';
}
