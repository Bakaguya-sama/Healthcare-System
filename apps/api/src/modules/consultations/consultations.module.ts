import { ICE_SERVER_PROVIDER } from './application/ports/ice-server-provider.port';
import { ConfigService } from '@nestjs/config';
import {
  MeteredIceServerProvider,
  SharedSecretIceServerProvider,
} from './infrastructure/ice-server.provider';
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { NotificationsModule } from '../notifications/notifications.module';
import { UsersModule } from '../users/users.module';
import {
  Consultation,
  ConsultationSchema,
} from './domain/entities/consultations/consultation.entity';
import { ConsultationsService } from './application/services/consultations/consultations.service';
import { ConsultationsController } from './presentation/controllers/consultations/consultations.controller';
import { ConsultationsGateway } from './presentation/gateways/consultations/consultations.gateway';
import { FilesModule } from '../../infrastructure/files/files.module';
import { PresenceModule } from '../../infrastructure/realtime/presence/presence.module';
import { WsThrottleGuard } from '../../core/throttling/ws-throttle.guard';
import { ChatController } from './presentation/controllers/messaging/chat.controller';
import { ChatGateway } from './presentation/gateways/messaging/chat.gateway';
import { ChatService } from './application/services/messaging/chat.service';
import {
  Message,
  MessageSchema,
} from './domain/entities/messaging/message.entity';
import { ReviewsController } from './presentation/controllers/reviews/reviews.controller';
import { ReviewsService } from './application/services/reviews/reviews.service';
import { Review, ReviewSchema } from './domain/entities/reviews/review.entity';
import { ConsultationHeartbeatService } from './application/services/consultations/consultation-heartbeat.service';
import { CARE_REPORT_PORT } from './application/ports/care-report.port';
import { CARE_ALERT_CONSULTATION_PORT } from './application/ports/care-alert-consultation.port';
import { CareAlertConsultationService } from './application/services/consultations/care-alert-consultation.service';
import { PlatformAuditModule } from '../platform-audit/platform-audit.module';
import { OutboxModule } from '../../infrastructure/outbox/outbox.module';
import { BillingModule } from '../billing/billing.module';
import {
  AvailabilitySlot,
  AvailabilitySlotLock,
  AvailabilitySlotLockSchema,
  AvailabilitySlotSchema,
} from './domain/entities/availability/availability-slot.entity';
import { AvailabilitySlotService } from './application/services/availability/availability-slot.service';
import { AvailabilitySlotsController } from './presentation/controllers/availability/availability-slots.controller';
import { BookingPolicyService } from './application/services/consultations/booking-policy';
import { ScheduledBookingService } from './application/services/consultations/scheduled-booking.service';
import { ConsultationQueueService } from './application/services/consultations/consultation-queue.service';
import { DoctorQueueController } from './presentation/controllers/consultations/doctor-queue.controller';
import { CARE_TASK_CONSULTATION_PORT } from './application/ports/care-task-consultation.port';
import { CareTaskConsultationLinkService } from './application/services/consultations/care-task-consultation-link.service';
import { ConsultationCallService } from './application/services/consultations/consultation-call.service';
import { CONSULTATION_CALL_SIGNALING } from './application/ports/consultation-call-signaling.port';
import { RedisConsultationCallSignalingAdapter } from './infrastructure/redis-consultation-call-signaling.adapter';
import { AuthenticationModule } from '../authentication/authentication.module';
import { CallInvitationsController } from './presentation/controllers/consultations/call-invitations.controller';
import { CallInvitationsService } from './application/services/consultations/call-invitations.service';
import { CALL_INVITATIONS } from './application/ports/call-invitations.port';
import { MongooseCallInvitationsRepository } from './infrastructure/mongoose/repositories/mongoose-call-invitations.repository';
import {
  CallInvitationRecord,
  CallInvitationSchema,
} from './infrastructure/mongoose/schemas/call-invitation.schema';
import { DeliverCallInvitation } from './application/services/consultations/deliver-call-invitation.service';

@Module({
  imports: [
    UsersModule,
    AuthenticationModule,
    NotificationsModule,
    FilesModule,
    PresenceModule,
    PlatformAuditModule,
    OutboxModule,
    BillingModule,
    MongooseModule.forFeature([
      { name: CallInvitationRecord.name, schema: CallInvitationSchema },
      { name: Consultation.name, schema: ConsultationSchema },
      { name: Message.name, schema: MessageSchema },
      { name: Review.name, schema: ReviewSchema },
      { name: AvailabilitySlot.name, schema: AvailabilitySlotSchema },
      {
        name: AvailabilitySlotLock.name,
        schema: AvailabilitySlotLockSchema,
      },
    ]),
  ],
  controllers: [
    CallInvitationsController,
    ConsultationsController,
    AvailabilitySlotsController,
    DoctorQueueController,
    ChatController,
    ReviewsController,
  ],
  providers: [
    DeliverCallInvitation,
    CallInvitationsService,
    MongooseCallInvitationsRepository,
    {
      provide: CALL_INVITATIONS,
      useExisting: MongooseCallInvitationsRepository,
    },
    ConsultationsService,
    ConsultationsGateway,
    ConsultationHeartbeatService,
    CareAlertConsultationService,
    ChatService,
    ChatGateway,
    ReviewsService,
    WsThrottleGuard,
    BookingPolicyService,
    AvailabilitySlotService,
    ScheduledBookingService,
    ConsultationQueueService,
    CareTaskConsultationLinkService,
    ConsultationCallService,
    MeteredIceServerProvider,
    SharedSecretIceServerProvider,
    {
      provide: ICE_SERVER_PROVIDER,
      inject: [
        ConfigService,
        MeteredIceServerProvider,
        SharedSecretIceServerProvider,
      ],
      useFactory: (
        config: ConfigService,
        metered: MeteredIceServerProvider,
        shared: SharedSecretIceServerProvider,
      ) =>
        config.get<string>('RTC_TURN_PROVIDER') === 'metered'
          ? metered
          : shared,
    },
    RedisConsultationCallSignalingAdapter,
    {
      provide: CONSULTATION_CALL_SIGNALING,
      useExisting: RedisConsultationCallSignalingAdapter,
    },
    {
      provide: CARE_REPORT_PORT,
      useExisting: ConsultationsService,
    },
    {
      provide: CARE_ALERT_CONSULTATION_PORT,
      useExisting: CareAlertConsultationService,
    },
    {
      provide: CARE_TASK_CONSULTATION_PORT,
      useExisting: CareTaskConsultationLinkService,
    },
  ],
  exports: [
    DeliverCallInvitation,
    CallInvitationsService,
    ConsultationsService,
    ChatService,
    ReviewsService,
    CARE_REPORT_PORT,
    CARE_ALERT_CONSULTATION_PORT,
    AvailabilitySlotService,
    ScheduledBookingService,
    ConsultationQueueService,
    CARE_TASK_CONSULTATION_PORT,
  ],
})
export class ConsultationsModule {}
