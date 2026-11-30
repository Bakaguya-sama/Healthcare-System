import { NotificationSeverity } from '../../modules/notifications/domain/entities/notification.entity';

export function renderCareAlertNotification(input: {
  severity: 'attention' | 'urgent';
}): { severity: NotificationSeverity; title: string; message: string } {
  if (input.severity === 'urgent')
    return {
      severity: NotificationSeverity.CRITICAL,
      title: 'Immediate health attention needed',
      message:
        'A monitoring activity needs immediate attention. This is not a diagnosis. If you have severe symptoms or feel unsafe, contact local emergency services or an appropriate healthcare facility.',
    };
  return {
    severity: NotificationSeverity.WARNING,
    title: 'Monitoring activity needs attention',
    message:
      'A monitoring activity needs review. This is not a diagnosis. See the details in the app or contact a healthcare professional if you have concerning symptoms.',
  };
}
