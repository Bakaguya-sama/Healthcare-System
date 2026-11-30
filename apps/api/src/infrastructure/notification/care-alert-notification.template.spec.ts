import { NotificationSeverity } from '../../modules/notifications/domain/entities/notification.entity';
import { renderCareAlertNotification } from './care-alert-notification.template';

describe('care alert notification templates', () => {
  it('uses an approved non-diagnostic urgent template', () => {
    const notification = renderCareAlertNotification({ severity: 'urgent' });
    expect(notification.severity).toBe(NotificationSeverity.CRITICAL);
    expect(notification.message).toContain('not a diagnosis');
    expect(notification.message).not.toMatch(/mg|liều|thuốc/i);
  });
});
