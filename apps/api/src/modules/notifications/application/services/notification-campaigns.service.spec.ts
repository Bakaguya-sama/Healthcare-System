import { NotificationCampaignsService } from './notification-campaigns.service';
import { NOTIFICATION_CAMPAIGN_MAX_RECIPIENTS } from '../../domain/campaign/notification-campaign';

describe('NotificationCampaignsService feature kill switch', () => {
  it('stops campaign batch selection when campaigns are disabled', async () => {
    const campaigns = { findDue: jest.fn() };
    const service = new NotificationCampaignsService(
      campaigns as never,
      {} as never,
      { get: () => false } as never,
    );

    await expect(service.processDueBatch()).resolves.toEqual({ processed: 0, disabled: true });
    expect(campaigns.findDue.mock.calls).toHaveLength(0);
  });

  it('enforces the recipient cap even on a final partial page', async () => {
    const now = new Date();
    const campaign = { _id: 'campaign', status: 'processing', totalRecipients: NOTIFICATION_CAMPAIGN_MAX_RECIPIENTS - 1, audienceUpperBound: { createdAt: now, userId: 'upper' }, targetType: 'all', targetFilter: {} };
    const campaigns = { findDue: jest.fn().mockResolvedValue([campaign]), commitBatch: jest.fn().mockResolvedValue(undefined) };
    const users = { findNotificationAudiencePage: jest.fn().mockResolvedValue([{ id: 'first', createdAt: now }, { id: 'second', createdAt: now }]) };
    const service = new NotificationCampaignsService(campaigns as never, users as never, { get: () => true } as never);

    await service.processDueBatch();

    expect(campaigns.commitBatch).toHaveBeenCalledWith(expect.objectContaining({ recipients: [{ id: 'first', createdAt: now }], failedAtCap: true, hasMore: false }));
  });

  it('continues to the next empty campaign when another worker commits first', async () => {
    const campaigns = {
      findDue: jest.fn().mockResolvedValue([
        { _id: 'first', status: 'processing' }, { _id: 'second', status: 'processing' },
      ]),
      commitBatch: jest.fn().mockRejectedValueOnce(new Error('CAMPAIGN_BATCH_CONFLICT')).mockResolvedValueOnce(undefined),
      recordBatchFailure: jest.fn(),
    };
    const service = new NotificationCampaignsService(campaigns as never, {} as never, { get: () => true } as never);
    await expect(service.processDueBatch()).resolves.toEqual({ processed: 0, disabled: false });
    expect(campaigns.commitBatch).toHaveBeenCalledTimes(2);
    expect(campaigns.recordBatchFailure).not.toHaveBeenCalled();
  });

  it('records retry when an empty campaign fails to commit', async () => {
    const campaigns = {
      findDue: jest.fn().mockResolvedValue([{ _id: 'first', status: 'processing' }]),
      commitBatch: jest.fn().mockRejectedValue(new Error('temporary')),
      recordBatchFailure: jest.fn().mockResolvedValue('retry'),
    };
    const service = new NotificationCampaignsService(campaigns as never, {} as never, { get: () => true } as never);
    await service.processDueBatch();
    expect(campaigns.recordBatchFailure).toHaveBeenCalledWith('first', undefined);
  });

  it('computes estimatedRecipients for draft/scheduled campaigns and returns null for terminal states', async () => {
    const rows = [
      { _id: '1', createdBy: 'admin', status: 'draft', targetType: 'all', targetFilter: {}, totalRecipients: 0, revision: 1 },
      { _id: '2', createdBy: 'admin', status: 'scheduled', targetType: 'all', targetFilter: {}, totalRecipients: 0, revision: 2 },
      { _id: '3', createdBy: 'admin', status: 'cancelled', targetType: 'all', targetFilter: {}, totalRecipients: 0, revision: 2 },
      { _id: '4', createdBy: 'admin', status: 'completed', targetType: 'segment', targetFilter: { roles: ['doctor'] }, totalRecipients: 5, revision: 3 },
    ];
    const campaigns = {
      list: jest.fn().mockResolvedValue(rows),
      get: jest.fn().mockResolvedValue(rows[0]),
    };
    const users = {
      countNotificationAudience: jest.fn().mockResolvedValue(4),
    };
    const service = new NotificationCampaignsService(campaigns as never, users as never, { get: () => true } as never);

    const listed = await service.list(undefined, 1, 20);
    expect(listed.data.map((item) => item.estimatedRecipients)).toEqual([4, 4, null, null]);
    expect(users.countNotificationAudience).toHaveBeenCalledTimes(1);

    const fetched = await service.get('507f1f77bcf86cd799439011');
    expect(fetched.data.estimatedRecipients).toBe(4);
  });
});
