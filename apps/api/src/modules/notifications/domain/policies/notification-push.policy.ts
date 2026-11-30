import { NotificationCategory } from '../entities/notification.entity';

const PUSH_ELIGIBLE_CATEGORIES = new Set<NotificationCategory>([
  NotificationCategory.APPOINTMENT,
  NotificationCategory.CONSULTATION_UPDATE,
  NotificationCategory.PATIENT_TASK_REMINDER,
  NotificationCategory.CAMPAIGN,
]);

export function maySendPushForCategory(category: NotificationCategory) {
  return PUSH_ELIGIBLE_CATEGORIES.has(category);
}
