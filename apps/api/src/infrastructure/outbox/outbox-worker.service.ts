import { Types } from 'mongoose';
import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createNodeRedisClient,
  Queue,
  UnrecoverableError,
  Worker,
} from 'bullmq';
import { RedisService } from '../redis/redis.service';
import { OutboxService } from './outbox.service';
import { NotificationsService } from '../../modules/notifications/application/services/notifications.service';
import { renderCareAlertNotification } from '../notification/care-alert-notification.template';
import { CareTaskSchedulerService } from '../../modules/chronic-care/application/services/care-task-scheduler.service';
import { CareTaskReminderService } from '../../modules/chronic-care/application/services/care-task-reminder.service';
import {
  NotificationSeverity,
  NotificationCategory,
} from '../../modules/notifications/domain/entities/notification.entity';
import { NOTIFICATION_REALTIME_CHANNEL } from '../realtime/notification-realtime-channel';
import { CareMetricEvaluationService } from '../../modules/chronic-care/application/services/care-metric-evaluation.service';
import { ConsultationStaleRecoveryService } from '../../modules/consultations/application/services/consultations/consultation-stale-recovery.service';
import { PaymentRefundService } from '../../modules/billing/application/services/payment-refund.service';
import { REFUND_EVENT } from '../../modules/billing/domain/policies/payment-refund';
import { SubscriptionPaymentGrantService } from '../../modules/billing/application/services/subscription-payment-grant.service';
import { CareTaskPolicyEventService } from '../../modules/chronic-care/application/services/care-task-policy-event.service';
import { CareReportExportProcessorService } from '../../modules/chronic-care/application/services/care-report-export-processor.service';
import { AuthEmailDeliveryService } from '../../modules/authentication/infrastructure/email/auth-email-delivery.service';
import { IngestApprovedKnowledgeDocumentService } from '../../modules/ai-advisory/application/knowledge-base/documents/ingest-approved-knowledge-document.service';
import { ModuleRef } from '@nestjs/core';
import { ScheduleFamilyReminders } from '../../modules/family-companion/application/use-cases/schedule-family-reminders.use-case';
import { DeliverFamilyReminder } from '../../modules/family-companion/application/use-cases/deliver-family-reminder.use-case';
import { ExpireFamilyInvitations } from '../../modules/family-companion/application/use-cases/expire-family-invitations.use-case';
import { FamilyHealthSharingNotificationService } from '../../modules/family-companion/infrastructure/outbox/family-health-sharing-notification.service';
import { NotificationCampaignsService } from '../../modules/notifications/application/services/notification-campaigns.service';
import { DeliverNotificationPush } from '../../modules/notifications/application/services/deliver-notification-push.service';
import { DeliverCallInvitation } from '../../modules/consultations/application/services/consultations/deliver-call-invitation.service';

const OUTBOX_QUEUE = 'healthcare-outbox';
const DISPATCH_JOB = 'dispatch-pending-events';
const CARE_TASK_SCHEDULE_JOB = 'schedule-care-tasks';
const CARE_TASK_RECONCILIATION_JOB = 'reconcile-inactive-care-tasks';
const CONSULTATION_STALE_RECOVERY_JOB = 'recover-stale-consultations';
const PAYMENT_RECONCILIATION_JOB = 'reconcile-payment-grants';
const CARE_REPORT_EXPORT_CLEANUP_JOB = 'cleanup-care-report-exports';
const FAMILY_INVITATION_EXPIRY_JOB = 'expire-family-invitations';
const FAMILY_WEEKLY_PROGRESS_JOB = 'schedule-family-weekly-progress';
const FAMILY_MISSED_TASK_JOB = 'schedule-family-missed-task-reminders';
const NOTIFICATION_CAMPAIGN_JOB = 'process-notification-campaigns';
const OUTBOX_OBSERVATION_INTERVAL_MS = 60_000;
const OUTBOX_PENDING_LAG_WARNING_MS = 5 * 60_000;

@Injectable()
export class OutboxWorkerService
  implements OnModuleInit, OnApplicationShutdown
{
  private readonly logger = new Logger(OutboxWorkerService.name);
  private queue?: Queue;
  private worker?: Worker;
  private lastObservedAt = 0;
  private readonly careAutomationEnabled: boolean;
  private readonly consultationRecoveryEnabled: boolean;
  private readonly paymentReconciliationEnabled: boolean;
  private readonly familyCompanionEnabled: boolean;
  private familyReminderScheduler?: ScheduleFamilyReminders;
  private familyReminderDelivery?: DeliverFamilyReminder;
  private familyInvitationExpiry?: ExpireFamilyInvitations;
  private familyHealthSharingNotification?: FamilyHealthSharingNotificationService;
  private notificationCampaigns?: NotificationCampaignsService;
  private notificationPushDelivery?: DeliverNotificationPush;
  constructor(
    private readonly config: ConfigService,
    private readonly outbox: OutboxService,
    private readonly redis: RedisService,
    private readonly notifications: NotificationsService,
    private readonly careTasks: CareTaskSchedulerService,
    private readonly reminders: CareTaskReminderService,
    private readonly careMetrics: CareMetricEvaluationService,
    private readonly staleConsultations: ConsultationStaleRecoveryService,
    private readonly subscriptionGrants: SubscriptionPaymentGrantService,
    @Optional()
    private readonly careTaskPolicyEvents?: CareTaskPolicyEventService,
    @Optional()
    private readonly careReportExports?: CareReportExportProcessorService,
    @Optional()
    private readonly authEmailDelivery?: AuthEmailDeliveryService,
    @Optional()
    private readonly knowledgeIngestion?: IngestApprovedKnowledgeDocumentService,
    @Optional()
    private readonly moduleRef?: ModuleRef,
    @Optional() private readonly callInvitations?: DeliverCallInvitation,
  ) {
    this.careAutomationEnabled =
      this.config.get<boolean>('CARE_MONITORING_AUTOMATION_ENABLED') === true;
    this.consultationRecoveryEnabled =
      this.config.get<boolean>('CONSULTATION_STALE_RECOVERY_ENABLED') === true;
    this.paymentReconciliationEnabled =
      this.config.get<boolean>('PAYMENT_RECONCILIATION_ENABLED') === true;
    this.familyCompanionEnabled =
      this.config.get<boolean>('FAMILY_COMPANION_ENABLED') === true;
  }

  async onModuleInit() {
    this.familyReminderScheduler = this.moduleRef?.get(
      ScheduleFamilyReminders,
      { strict: false },
    );
    this.familyReminderDelivery = this.moduleRef?.get(DeliverFamilyReminder, {
      strict: false,
    });
    this.familyInvitationExpiry = this.moduleRef?.get(ExpireFamilyInvitations, {
      strict: false,
    });
    this.familyHealthSharingNotification = this.moduleRef?.get(
      FamilyHealthSharingNotificationService,
      { strict: false },
    );
    this.notificationCampaigns = this.moduleRef?.get(
      NotificationCampaignsService,
      { strict: false },
    );
    this.notificationPushDelivery = this.moduleRef?.get(
      DeliverNotificationPush,
      { strict: false },
    );
    const connection = createNodeRedisClient(this.redis.client as never);
    const prefix = this.config.get<string>('OUTBOX_QUEUE_PREFIX') ?? 'bull';
    this.queue = new Queue(OUTBOX_QUEUE, { connection, prefix });
    this.worker = new Worker(
      OUTBOX_QUEUE,
      async (job) =>
        job.name === DISPATCH_JOB
          ? this.dispatchOnce()
          : job.name === CARE_TASK_SCHEDULE_JOB
            ? this.careAutomationEnabled
              ? this.careTasks.scheduleActiveEnrollments()
              : undefined
            : job.name === CARE_TASK_RECONCILIATION_JOB
              ? this.careTasks.reconcileInactiveEnrollmentTasks()
              : job.name === CONSULTATION_STALE_RECOVERY_JOB
                ? this.consultationRecoveryEnabled
                  ? this.staleConsultations.recover()
                  : undefined
                : job.name === PAYMENT_RECONCILIATION_JOB
                  ? this.paymentReconciliationEnabled
                    ? this.subscriptionGrants.reconcilePaidWithoutGrant()
                    : undefined
                  : job.name === CARE_REPORT_EXPORT_CLEANUP_JOB
                    ? this.careReportExports?.cleanupExpired()
                    : job.name === FAMILY_INVITATION_EXPIRY_JOB
                      ? this.familyInvitationExpiry?.execute()
                      : job.name === FAMILY_WEEKLY_PROGRESS_JOB
                        ? this.familyReminderScheduler?.scheduleWeeklyProgressReminders()
                        : job.name === FAMILY_MISSED_TASK_JOB
                          ? this.familyReminderScheduler?.scheduleMissedTaskReminders()
                          : job.name === NOTIFICATION_CAMPAIGN_JOB
                            ? this.notificationCampaigns?.processDueBatch()
                            : this.deliverEvent(
                                String(job.data.eventId),
                                job.attemptsMade,
                                job.opts.attempts ?? 1,
                              ),
      { connection, prefix, concurrency: 4 },
    );
    await this.queue.upsertJobScheduler(
      'outbox-dispatch-schedule',
      { every: 5_000 },
      {
        name: DISPATCH_JOB,
        data: {},
        opts: { removeOnComplete: 100, removeOnFail: 100 },
      },
    );
    if (this.careAutomationEnabled) {
      await this.queue.upsertJobScheduler(
        'care-task-schedule',
        { every: 60_000 },
        {
          name: CARE_TASK_SCHEDULE_JOB,
          data: {},
          opts: { removeOnComplete: 100, removeOnFail: 100 },
        },
      );
    } else {
      await this.queue.removeJobScheduler('care-task-schedule');
    }
    // Reconciliation only cancels tasks whose enrollment is missing or no
    // longer active. It must continue even while new care automation is off.
    await this.queue.upsertJobScheduler(
      'care-task-inactive-reconciliation',
      { every: 5 * 60_000 },
      {
        name: CARE_TASK_RECONCILIATION_JOB,
        data: {},
        opts: { removeOnComplete: 100, removeOnFail: 100 },
      },
    );
    if (this.consultationRecoveryEnabled) {
      await this.queue.upsertJobScheduler(
        'consultation-stale-recovery',
        { every: 60_000 },
        {
          name: CONSULTATION_STALE_RECOVERY_JOB,
          data: {},
          opts: { removeOnComplete: 100, removeOnFail: 100 },
        },
      );
    } else {
      await this.queue.removeJobScheduler('consultation-stale-recovery');
    }
    if (this.paymentReconciliationEnabled) {
      await this.queue.upsertJobScheduler(
        'payment-grant-reconciliation',
        { every: 60_000 },
        {
          name: PAYMENT_RECONCILIATION_JOB,
          data: {},
          opts: { removeOnComplete: 100, removeOnFail: 100 },
        },
      );
    } else {
      await this.queue.removeJobScheduler('payment-grant-reconciliation');
    }
    if (this.careReportExports) {
      await this.queue.upsertJobScheduler(
        'care-report-export-cleanup',
        { every: 60_000 },
        {
          name: CARE_REPORT_EXPORT_CLEANUP_JOB,
          data: {},
          opts: { removeOnComplete: 100, removeOnFail: 100 },
        },
      );
    }
    if (this.familyCompanionEnabled) {
      await this.queue.upsertJobScheduler(
        'family-invitation-expiry',
        { every: 60_000 },
        {
          name: FAMILY_INVITATION_EXPIRY_JOB,
          data: {},
          opts: { removeOnComplete: 100, removeOnFail: 100 },
        },
      );
    } else {
      await this.queue.removeJobScheduler('family-invitation-expiry');
    }
    if (this.familyCompanionEnabled) {
      await this.queue.upsertJobScheduler(
        'family-weekly-progress',
        { every: 3_600_000 },
        {
          name: FAMILY_WEEKLY_PROGRESS_JOB,
          data: {},
          opts: { removeOnComplete: 100, removeOnFail: 100 },
        },
      );
    } else {
      await this.queue.removeJobScheduler('family-weekly-progress');
    }
    if (this.familyCompanionEnabled) {
      await this.queue.upsertJobScheduler(
        'family-missed-task-reminders',
        { every: 60_000 },
        {
          name: FAMILY_MISSED_TASK_JOB,
          data: {},
          opts: { removeOnComplete: 100, removeOnFail: 100 },
        },
      );
    } else {
      await this.queue.removeJobScheduler('family-missed-task-reminders');
    }
    if (this.config.get<boolean>('NOTIFICATION_CAMPAIGNS_ENABLED') === true) {
      await this.queue.upsertJobScheduler(
        'notification-campaign-processing',
        { every: 5_000 },
        {
          name: NOTIFICATION_CAMPAIGN_JOB,
          data: {},
          opts: { removeOnComplete: 100, removeOnFail: 100 },
        },
      );
    } else {
      await this.queue.removeJobScheduler('notification-campaign-processing');
    }
  }

  private async dispatchOnce() {
    const events = await this.outbox.claimBatch(50, 30_000, [
      ...(this.careAutomationEnabled
        ? []
        : [
            'health.metric.recorded',
            'care.task.reminder',
            'care.task.missed-reminder.v1',
            'care.task.check_in.submitted.v1',
          ]),
      ...(this.familyCompanionEnabled
        ? []
        : [
            'family.reminder.dispatch.v1',
            'family.health-metric-sharing.changed.v1',
          ]),
    ]);
    for (const event of events) {
      await this.queue!.add(
        'deliver-event',
        { eventId: String(event._id) },
        {
          jobId: event.idempotencyKey.replace(/:/g, '.'),
          attempts: event.maxAttempts,
          backoff: { type: 'exponential', delay: 1_000 },
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    }
    await this.observeOutbox();
  }

  /**
   * Emits bounded, structured operational signals without exposing outbox
   * payloads. Deployment log collection alerts on dead events or sustained lag.
   */
  private async observeOutbox() {
    if (Date.now() - this.lastObservedAt < OUTBOX_OBSERVATION_INTERVAL_MS)
      return;
    this.lastObservedAt = Date.now();
    const metrics = await this.outbox.getMetrics();
    const counts = Object.fromEntries(
      metrics.byStatus.map((entry) => [entry._id, entry.count]),
    );
    const fields = {
      event: 'outbox.health',
      pending: counts.pending ?? 0,
      processing: counts.processing ?? 0,
      delivered: counts.delivered ?? 0,
      dead: counts.dead ?? 0,
      oldestPendingAgeMs: metrics.oldestPendingAgeMs,
    };
    if (fields.dead > 0) {
      this.logger.error(fields);
      return;
    }
    if (fields.oldestPendingAgeMs >= OUTBOX_PENDING_LAG_WARNING_MS) {
      this.logger.warn(fields);
      return;
    }
    this.logger.debug(fields);
  }

  private async deliverEvent(
    eventId: string,
    attemptsMade: number,
    attempts: number,
  ) {
    const event = await this.outbox.getProcessing(eventId);
    if (!event) return;
    if (
      !this.familyCompanionEnabled &&
      [
        'family.health-metric-sharing.changed.v1',
        'family.reminder.dispatch.v1',
      ].includes(event.eventType)
    ) {
      await this.outbox.deferUntil(event._id, new Date(Date.now() + 60_000));
      return;
    }
    if (
      !this.careAutomationEnabled &&
      [
        'health.metric.recorded',
        'care.task.reminder',
        'care.task.missed-reminder.v1',
        'care.task.check_in.submitted.v1',
      ].includes(event.eventType)
    ) {
      await this.outbox.deferUntil(event._id, new Date(Date.now() + 60_000));
      return;
    }
    try {
      if (event.eventType === 'auth.otp-delivery.requested.v1') {
        const payload = event.payload as {
          userId?: string;
          purpose?: 'email_verification' | 'password_reset';
        };
        if (!payload.userId || !payload.purpose || !this.authEmailDelivery)
          throw new Error('Invalid auth email delivery event');
        await this.authEmailDelivery.deliverOtp(
          payload.userId,
          payload.purpose,
        );
        await this.outbox.markDelivered(event._id);
        return;
      }
      if (event.eventType === 'notification.campaign.command.v1') {
        await this.outbox.markDelivered(event._id);
        return;
      }
      if (
        [
          'consultation.call.invited.v1',
          'consultation.call.changed.v1',
          'consultation.call.expire.v1',
        ].includes(event.eventType)
      ) {
        const { callId } = event.payload as { callId?: string };
        if (!callId || !this.callInvitations)
          throw new Error('INVALID_CALL_INVITATION_EVENT');
        const recheck = await this.callInvitations.deliver(
          event.eventType,
          callId,
        );
        if (recheck) {
          await this.outbox.deferUntil(
            event._id,
            new Date(Date.now() + 15_000),
          );
          return;
        }
        await this.outbox.markDelivered(event._id);
        return;
      }
      if (event.eventType === 'notification.push.requested.v1') {
        const payload = event.payload as {
          notificationId?: string;
          pushRequested?: boolean;
        };
        if (!payload.notificationId || !this.notificationPushDelivery)
          throw new Error('INVALID_NOTIFICATION_PUSH_EVENT');
        if (this.config.get<boolean>('NOTIFICATION_FCM_ENABLED') !== true) {
          await this.outbox.deferUntil(
            event._id,
            new Date(Date.now() + 60_000),
          );
          return;
        }
        await this.notificationPushDelivery.execute(
          payload.notificationId,
          payload.pushRequested === true,
        );
        await this.outbox.markDelivered(event._id);
        return;
      }
      if (event.eventType === 'auth.session.revoked.v1') {
        const payload = event.payload as {
          userId?: string;
          sessionId?: string;
        };
        if (
          !payload.userId ||
          !/^[a-f\d]{24}$/i.test(payload.userId) ||
          !payload.sessionId ||
          !/^[a-f\d]{24}$/i.test(payload.sessionId)
        ) {
          throw new Error('INVALID_AUTH_SESSION_REVOCATION_EVENT');
        }
        const namespace = this.config.getOrThrow<string>('REDIS_NAMESPACE');
        await this.redis.run(
          this.redis.client.publish(
            `${namespace}:auth:session-revoked:v1`,
            JSON.stringify({
              userId: payload.userId,
              sessionId: payload.sessionId,
            }),
          ),
        );
        await this.outbox.markDelivered(event._id);
        return;
      }
      if (event.eventType === 'knowledge.document.ingestion.requested.v1') {
        const payload = event.payload as {
          documentId?: string;
          ingestionVersion?: number;
        };
        if (
          typeof payload.documentId !== 'string' ||
          !Types.ObjectId.isValid(payload.documentId) ||
          typeof payload.ingestionVersion !== 'number' ||
          !Number.isInteger(payload.ingestionVersion) ||
          payload.ingestionVersion < 1 ||
          !this.knowledgeIngestion
        )
          throw new Error('Invalid knowledge document ingestion event');
        try {
          await this.knowledgeIngestion.ingest(
            payload.documentId,
            payload.ingestionVersion,
            attemptsMade + 1 >= attempts ||
              event.attemptCount + 1 >= event.maxAttempts,
          );
        } catch (error) {
          if (error instanceof BadRequestException)
            throw new UnrecoverableError(
              'Knowledge ingestion input is invalid',
            );
          throw error;
        }
        await this.outbox.markDelivered(event._id);
        return;
      }
      if (event.eventType === 'family.reminder.dispatch.v1') {
        const payload = event.payload as { familyReminderId?: string };
        if (!payload.familyReminderId || !this.familyReminderDelivery)
          throw new Error('Invalid family reminder payload');
        const delivery = await this.familyReminderDelivery.execute(
          payload.familyReminderId,
          String(event._id),
        );
        if (delivery && ('deferred' in delivery || 'acknowledged' in delivery))
          return;
        await this.outbox.markDelivered(event._id);
        return;
      }
      if (event.eventType === 'family.health-metric-sharing.changed.v1') {
        const payload = event.payload as {
          familyLinkId?: string;
          invitationVersion?: number;
          revision?: number;
        };
        if (
          !payload.familyLinkId ||
          !Number.isInteger(payload.invitationVersion) ||
          !Number.isInteger(payload.revision) ||
          !this.familyHealthSharingNotification
        )
          throw new Error('INVALID_FAMILY_SHARING_EVENT');
        await this.familyHealthSharingNotification.deliver({
          familyLinkId: payload.familyLinkId,
          invitationVersion: payload.invitationVersion!,
          revision: payload.revision!,
        });
        await this.outbox.markDelivered(event._id);
        return;
      }
      if (
        event.eventType.startsWith('family.') &&
        event.eventType !== 'family.reminder.dispatch.v1'
      ) {
        // Lifecycle events are durable audit/outbox facts; they have no external
        // transport in E2, so acknowledge them without publishing payloads.
        await this.outbox.markDelivered(event._id);
        return;
      }
      if (
        [
          'knowledge.candidate.proposed.v1',
          'knowledge.candidate.discovered.v1',
          'knowledge.candidate.promoted.v1',
          'knowledge.candidate.rejected.v1',
          'knowledge.benchmark.seeded.v1',
        ].includes(event.eventType)
      ) {
        // Candidate transitions are already durable and audit logged. Delivery
        // records completion without placing external literature in retrieval.
        await this.outbox.markDelivered(event._id);
        return;
      }
      if (event.eventType === REFUND_EVENT) {
        const { refundId, attempt, scenario } = event.payload;
        if (
          typeof refundId !== 'string' ||
          typeof attempt !== 'number' ||
          typeof scenario !== 'string'
        )
          throw new Error('Invalid mock refund event');
        const refunds = this.moduleRef?.get(PaymentRefundService, {
          strict: false,
        });
        if (!refunds) throw new Error('Mock refund worker is unavailable');
        await refunds.dispatch(refundId, attempt, scenario);
        await this.outbox.markDelivered(event._id);
        return;
      }
      if (event.eventType === 'subscription.grant.requested') {
        const payload = event.payload as { orderId?: string };
        if (!payload.orderId)
          throw new Error('Invalid subscription grant payload');
        await this.subscriptionGrants.grantForPaidOrder(payload.orderId);
        await this.outbox.markDelivered(event._id);
        return;
      }
      if (event.eventType === 'health.metric.recorded') {
        const payload = event.payload as { metricId?: string };
        if (!payload.metricId) throw new Error('Invalid care metric event');
        await this.careMetrics.evaluateRecordedMetric(payload.metricId);
        await this.outbox.markDelivered(event._id);
        return;
      }
      if (event.eventType === 'care.enrollment.tasks.sync.v1') {
        const payload = event.payload as {
          eventVersion?: number;
          enrollmentId?: string;
          revision?: number;
        };
        if (
          payload.eventVersion !== 1 ||
          !payload.enrollmentId ||
          !Number.isSafeInteger(payload.revision) ||
          (payload.revision ?? 0) < 1
        )
          throw new Error('Invalid enrollment task-sync payload');
        await this.careTasks.syncEnrollmentTasksToCurrentState(
          payload.enrollmentId,
          payload.revision!,
          new Date(),
          this.careAutomationEnabled,
        );
        await this.outbox.markDelivered(event._id);
        return;
      }
      if (event.eventType === 'care.task.check_in.submitted.v1') {
        const payload = event.payload as {
          eventVersion?: number;
          careTaskId?: string;
          enrollmentId?: string;
          schemaVersion?: string;
          submittedAt?: string;
        };
        if (
          payload.eventVersion !== 1 ||
          !payload.careTaskId ||
          !payload.enrollmentId ||
          payload.schemaVersion !== 'health-check-in.v1' ||
          !payload.submittedAt
        )
          throw new Error('Invalid Care Task check-in event');
        if (!this.careTaskPolicyEvents)
          throw new Error('Care Task policy event handler is unavailable');
        await this.careTaskPolicyEvents.evaluateCheckIn(
          payload.careTaskId,
          payload.enrollmentId,
        );
        await this.outbox.markDelivered(event._id);
        return;
      }
      if (event.eventType === 'care.report.export.requested.v1') {
        const payload = event.payload as {
          eventVersion?: number;
          exportId?: string;
        };
        if (payload.eventVersion !== 1 || !payload.exportId)
          throw new Error('Invalid CareReport export event');
        if (!this.careReportExports)
          throw new Error('CareReport export handler is unavailable');
        await this.careReportExports.process(
          payload.exportId,
          attemptsMade + 1 >= attempts,
        );
        await this.outbox.markDelivered(event._id);
        return;
      }
      if (event.eventType === 'consultation.care-task.lifecycle.v1') {
        const payload = event.payload as {
          eventVersion?: number;
          careTaskId?: string;
          consultationId?: string;
          outcome?: 'completed' | 'no_show' | 'cancelled' | 'rescheduled';
          occurredAt?: string;
          objectiveDisposition?: 'no_longer_required' | 'unknown';
        };
        if (
          payload.eventVersion !== 1 ||
          !payload.careTaskId ||
          !payload.consultationId ||
          !payload.outcome ||
          !payload.occurredAt
        )
          throw new Error('Invalid consultation Care Task lifecycle event');
        if (!this.careTaskPolicyEvents)
          throw new Error('Care Task policy event handler is unavailable');
        await this.careTaskPolicyEvents.applyConsultationLifecycle({
          careTaskId: payload.careTaskId,
          consultationId: payload.consultationId,
          outcome: payload.outcome,
          occurredAt: payload.occurredAt,
          objectiveDisposition: payload.objectiveDisposition,
        });
        await this.outbox.markDelivered(event._id);
        return;
      }
      if (event.eventType === 'care.task.reminder') {
        const payload = event.payload as {
          taskId?: string;
          patientId?: string;
          scheduledFor?: string;
        };
        if (!payload.taskId || !payload.patientId || !payload.scheduledFor)
          throw new Error('Invalid care task reminder payload');
        const scheduledFor = new Date(payload.scheduledFor);
        if (Number.isNaN(scheduledFor.getTime()))
          throw new Error('Invalid care task reminder time');
        if (scheduledFor > new Date()) {
          await this.outbox.deferUntil(event._id, scheduledFor);
          return;
        }
        if (
          await this.reminders.shouldNotify(payload.taskId, payload.patientId)
        ) {
          await this.notifications.create({
            userId: payload.patientId,
            severity: NotificationSeverity.INFO,
            category: NotificationCategory.PATIENT_TASK_REMINDER,
            title: 'Monitoring task reminder',
            message:
              'You have a health monitoring task to complete. See the details in the app.',
            uniqueKey: `care.task.reminder.${payload.taskId}`,
            resourceType: 'care_task',
            resourceId: payload.taskId,
            pushRequested: true,
          });
        }
        await this.outbox.markDelivered(event._id);
        return;
      }
      if (event.eventType === 'care.task.missed-reminder.v1') {
        const payload = event.payload as {
          taskId?: string;
          patientId?: string;
          scheduledFor?: string;
        };
        if (!payload.taskId || !payload.patientId || !payload.scheduledFor)
          throw new Error('Invalid missed Care Task reminder payload');
        const scheduledFor = new Date(payload.scheduledFor);
        if (Number.isNaN(scheduledFor.getTime()))
          throw new Error('Invalid missed Care Task reminder time');
        if (scheduledFor > new Date()) {
          await this.outbox.deferUntil(event._id, scheduledFor);
          return;
        }
        const alreadyRemindedDuringTaskWindow =
          await this.notifications.hasIdempotencyKey(
            `care.task.reminder.${payload.taskId}`,
          );
        if (
          !alreadyRemindedDuringTaskWindow &&
          (await this.reminders.shouldNotifyMissed(
            payload.taskId,
            payload.patientId,
          ))
        ) {
          await this.notifications.create({
            userId: payload.patientId,
            severity: NotificationSeverity.INFO,
            category: NotificationCategory.PATIENT_TASK_REMINDER,
            title: 'Monitoring task reminder',
            message:
              'You have an incomplete health monitoring task. See the details in the app.',
            uniqueKey: `care.task.missed-reminder.${payload.taskId}`,
            resourceType: 'care_task',
            resourceId: payload.taskId,
            pushRequested: true,
          });
        }
        await this.outbox.markDelivered(event._id);
        return;
      }
      if (
        event.eventType === 'care.alert.opened' ||
        event.eventType === 'care.alert.escalated'
      ) {
        const payload = event.payload as {
          alertId?: string;
          patientId?: string;
          severity?: 'attention' | 'urgent';
          evaluationId?: string;
        };
        if (
          !payload.alertId ||
          !payload.patientId ||
          !payload.severity ||
          (event.eventType === 'care.alert.escalated' && !payload.evaluationId)
        )
          throw new Error('Invalid care alert payload');
        const template = renderCareAlertNotification({
          severity: payload.severity,
        });
        await this.notifications.create({
          userId: payload.patientId,
          severity: template.severity,
          category: NotificationCategory.CARE_ALERT,
          title: template.title,
          message: template.message,
          resourceType: 'care_alert',
          resourceId: payload.alertId,
          uniqueKey:
            event.eventType === 'care.alert.escalated'
              ? `care.alert.notification.${payload.alertId}.${payload.evaluationId}`
              : `care.alert.notification.${payload.alertId}`,
        });
        await this.outbox.markDelivered(event._id);
        return;
      }
      if (
        [
          'consultation.on-demand-timeout-warning',
          'consultation.on-demand-timeout-extended',
          'consultation.on-demand-timeout-cancelled',
          'consultation.scheduled-stale-review',
        ].includes(event.eventType)
      ) {
        const payload = event.payload as {
          consultationId?: string;
          patientId?: string;
          doctorId?: string;
        };
        if (!payload.consultationId || !payload.patientId || !payload.doctorId)
          throw new Error('Invalid consultation recovery payload');
        const message =
          event.eventType === 'consultation.on-demand-timeout-warning'
            ? {
                severity: NotificationSeverity.WARNING,
                title: 'Consultation may be cancelled',
                message:
                  'The waiting consultation will be cancelled automatically if it does not start in time.',
              }
            : event.eventType === 'consultation.on-demand-timeout-extended'
              ? {
                  severity: NotificationSeverity.WARNING,
                  title: 'Consultation waiting time extended',
                  message:
                    'A waiting room connection was detected and the waiting time was extended once.',
                }
              : event.eventType === 'consultation.on-demand-timeout-cancelled'
                ? {
                    severity: NotificationSeverity.INFO,
                    title: 'Consultation cancelled automatically',
                    message:
                      'The consultation was cancelled because it did not start; any reserved usage was returned.',
                  }
                : {
                    severity: NotificationSeverity.WARNING,
                    title: 'Consultation review needed',
                    message:
                      'The appointment is over 24 hours old and has not ended. Please review it.',
                  };
        const recipients =
          event.eventType === 'consultation.scheduled-stale-review'
            ? [payload.doctorId]
            : [payload.patientId, payload.doctorId];
        for (const userId of recipients)
          await this.notifications.create({
            userId,
            severity: message.severity,
            category: NotificationCategory.CONSULTATION_UPDATE,
            title: message.title,
            message: message.message,
            resourceType: 'consultation',
            resourceId: payload.consultationId,
            uniqueKey: `${event.eventType}.${payload.consultationId}.${userId}`,
            pushRequested: true,
          });
        await this.outbox.markDelivered(event._id);
        return;
      }
      if (
        ![
          'notification.created',
          'notification.realtime',
          'care.alert.opened',
          'care.alert.inbox-invalidated',
          'care.alert.consultation-linked',
        ].includes(event.eventType)
      )
        throw new Error(`Unsupported outbox event: ${event.eventType}`);
      const realtimePayload = event.payload as {
        userId?: string;
        notificationId?: string;
        action?: string;
        category?: string;
      };
      if (!realtimePayload.userId || !realtimePayload.action) {
        if (
          event.eventType === 'notification.created' ||
          event.eventType === 'notification.realtime'
        )
          throw new Error('INVALID_NOTIFICATION_REALTIME_EVENT');
      }
      await this.redis.run(
        this.redis.client.publish(
          NOTIFICATION_REALTIME_CHANNEL,
          JSON.stringify({
            eventId: String(event._id),
            eventType: event.eventType,
            userId: realtimePayload.userId,
            ...(realtimePayload.notificationId
              ? { notificationId: realtimePayload.notificationId }
              : {}),
            ...(realtimePayload.action
              ? { action: realtimePayload.action }
              : {}),
            ...(realtimePayload.category
              ? { category: realtimePayload.category }
              : {}),
          }),
        ),
      );
      await this.outbox.markDelivered(event._id);
    } catch (error) {
      await this.outbox.recordAttemptFailure(
        event._id,
        error,
        error instanceof UnrecoverableError ||
          attemptsMade + 1 >= attempts ||
          (event.eventType === 'knowledge.document.ingestion.requested.v1' &&
            event.attemptCount + 1 >= event.maxAttempts),
      );
      throw error;
    }
  }

  async onApplicationShutdown() {
    await Promise.all([this.worker?.close(), this.queue?.close()]);
  }
}
