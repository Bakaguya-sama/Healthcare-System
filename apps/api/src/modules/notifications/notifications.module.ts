import { AndroidIncomingCallPush } from './application/services/android-incoming-call-push.service';
import { AuthenticationModule } from '../authentication/authentication.module';
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ConfigModule } from '@nestjs/config';
import { NotificationsService } from './application/services/notifications.service';
import { NotificationsController } from './presentation/controllers/notifications.controller';
import { NotificationCampaignsController } from './presentation/controllers/notification-campaigns.controller';
import { DeviceTokensController } from './presentation/controllers/device-tokens.controller';
import { NotificationsGateway } from './presentation/gateways/notifications.gateway';
import {
  Notification,
  NotificationSchema,
} from './domain/entities/notification.entity';
import { PresenceModule } from '../../infrastructure/realtime/presence/presence.module';
import { OutboxModule } from '../../infrastructure/outbox/outbox.module';
import { UsersModule } from '../users/users.module';
import { PlatformAuditModule } from '../platform-audit/platform-audit.module';
import { AuditLog, AuditLogSchema } from '../platform-audit/public-api';
import {
  OutboxEvent,
  OutboxEventSchema,
} from '../../infrastructure/outbox/entities/outbox-event.entity';
import {
  NotificationCampaign,
  NotificationCampaignSchema,
} from './infrastructure/mongoose/schemas/notification-campaign.schema';
import {
  UserDevice,
  UserDeviceSchema,
} from './infrastructure/mongoose/schemas/user-device.schema';
import { MongooseNotificationInboxRepository } from './infrastructure/mongoose/repositories/mongoose-notification-inbox.repository';
import { NOTIFICATION_INBOX_REPOSITORY } from './application/ports/notification-inbox.repository';
import { MongooseNotificationCampaignRepository } from './infrastructure/mongoose/repositories/mongoose-notification-campaign.repository';
import { NOTIFICATION_CAMPAIGN_REPOSITORY } from './application/ports/notification-campaign.repository';
import { NotificationCampaignsService } from './application/services/notification-campaigns.service';
import { MongooseDeviceTokenRepository } from './infrastructure/mongoose/repositories/mongoose-device-token.repository';
import { DEVICE_TOKEN_REPOSITORY } from './application/ports/device-token.repository';
import { DeviceTokenService } from './application/services/device-token.service';
import { FirebasePushProvider } from './infrastructure/providers/firebase-push.provider';
import { DeliverNotificationPush } from './application/services/deliver-notification-push.service';
import {
  NOTIFICATION_PUSH_REPOSITORY,
  PUSH_PROVIDER,
  ANDROID_CALL_DEVICES,
  ANDROID_CALL_PUSH_PROVIDER,
} from './application/ports/notification-push.port';
import { MongooseNotificationPushRepository } from './infrastructure/mongoose/repositories/mongoose-notification-push.repository';

@Module({
  imports: [
    AuthenticationModule,
    ConfigModule,
    MongooseModule.forFeature([
      { name: Notification.name, schema: NotificationSchema },
      { name: NotificationCampaign.name, schema: NotificationCampaignSchema },
      { name: UserDevice.name, schema: UserDeviceSchema },
      { name: AuditLog.name, schema: AuditLogSchema },
      { name: OutboxEvent.name, schema: OutboxEventSchema },
    ]),
    PresenceModule,
    OutboxModule,
    UsersModule,
    PlatformAuditModule,
  ],
  controllers: [
    DeviceTokensController,
    NotificationCampaignsController,
    NotificationsController,
  ],
  providers: [
    AndroidIncomingCallPush,
    NotificationsService,
    NotificationsGateway,
    MongooseNotificationInboxRepository,
    {
      provide: NOTIFICATION_INBOX_REPOSITORY,
      useExisting: MongooseNotificationInboxRepository,
    },
    MongooseNotificationCampaignRepository,
    {
      provide: NOTIFICATION_CAMPAIGN_REPOSITORY,
      useExisting: MongooseNotificationCampaignRepository,
    },
    NotificationCampaignsService,
    MongooseDeviceTokenRepository,
    {
      provide: DEVICE_TOKEN_REPOSITORY,
      useExisting: MongooseDeviceTokenRepository,
    },
    DeviceTokenService,
    FirebasePushProvider,
    { provide: PUSH_PROVIDER, useExisting: FirebasePushProvider },
    { provide: ANDROID_CALL_PUSH_PROVIDER, useExisting: FirebasePushProvider },
    MongooseNotificationPushRepository,
    {
      provide: ANDROID_CALL_DEVICES,
      useExisting: MongooseNotificationPushRepository,
    },
    {
      provide: NOTIFICATION_PUSH_REPOSITORY,
      useExisting: MongooseNotificationPushRepository,
    },
    DeliverNotificationPush,
  ],
  exports: [
    AndroidIncomingCallPush,
    NotificationsService,
    NotificationsGateway,
    NotificationCampaignsService,
    DeliverNotificationPush,
  ],
})
export class NotificationsModule {}
