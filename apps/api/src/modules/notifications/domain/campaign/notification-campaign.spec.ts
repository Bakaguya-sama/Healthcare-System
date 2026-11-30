import { canCancelCampaign, canEditCampaign, mayProcessCampaign, validateCampaignTarget } from './notification-campaign';

describe('notification campaign policy', () => {
  it('accepts only bounded individual and allowlisted role segments', () => {
    expect(() => validateCampaignTarget('individual', { userIds: ['65a000000000000000000001'] })).not.toThrow();
    expect(() => validateCampaignTarget('segment', { roles: ['patient', 'doctor'] })).not.toThrow();
    expect(() => validateCampaignTarget('segment', { roles: ['admin' as never] })).toThrow('CAMPAIGN_ROLE_NOT_ALLOWED');
    expect(() => validateCampaignTarget('individual', { userIds: [] })).toThrow('CAMPAIGN_RECIPIENT_LIMIT');
    expect(() => validateCampaignTarget('all', { roles: ['patient'] })).toThrow('CAMPAIGN_TARGET_MISMATCH');
  });

  it('allows edits and cancellation only before processing begins', () => {
    expect(canEditCampaign('draft')).toBe(true);
    expect(canEditCampaign('scheduled')).toBe(false);
    expect(canCancelCampaign('scheduled')).toBe(true);
    expect(canCancelCampaign('processing')).toBe(false);
    expect(mayProcessCampaign('processing')).toBe(true);
    expect(mayProcessCampaign('completed')).toBe(false);
  });
});
