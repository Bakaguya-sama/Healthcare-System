import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AdminRole, UserRole } from '../../../../core/domain/user.enums';
import { AdminRoles } from '../../../../core/decorators/admin-roles.decorator';
import { CurrentUser } from '../../../../core/decorators/current-user.decorator';
import { Roles } from '../../../../core/decorators/roles.decorator';
import { AdminRolesGuard } from '../../../../core/guards/admin-roles.guard';
import { JwtAuthGuard } from '../../../../core/guards/jwt-auth.guard';
import { RolesGuard } from '../../../../core/guards/roles.guard';
import { NotificationCampaignsService } from '../../application/services/notification-campaigns.service';
import {
  CancelNotificationCampaignDto,
  CreateNotificationCampaignDto,
  NotificationCampaignListResponseEnvelopeDto,
  NotificationCampaignResponseEnvelopeDto,
  QueryNotificationCampaignDto,
  ScheduleNotificationCampaignDto,
  UpdateNotificationCampaignDto,
} from '../dto/notification-campaign.dto';

@ApiTags('notification-campaigns')
@ApiBearerAuth()
@Controller('admin/notification-campaigns')
@UseGuards(JwtAuthGuard, RolesGuard, AdminRolesGuard)
@Roles(UserRole.ADMIN)
@AdminRoles(AdminRole.SUPER_ADMIN)
export class NotificationCampaignsController {
  constructor(private readonly campaigns: NotificationCampaignsService) {}

  @Post()
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiCreatedResponse({ type: NotificationCampaignResponseEnvelopeDto })
  createDraft(
    @CurrentUser('sub') actorId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() body: CreateNotificationCampaignDto,
  ) {
    return this.campaigns.createDraft(actorId, key, body);
  }

  @Patch(':id')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOkResponse({ type: NotificationCampaignResponseEnvelopeDto })
  updateDraft(
    @CurrentUser('sub') actorId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Param('id') id: string,
    @Body() body: UpdateNotificationCampaignDto,
  ) {
    const { expectedRevision, ...input } = body;
    return this.campaigns.updateDraft(
      actorId,
      key,
      id,
      expectedRevision,
      input,
    );
  }

  @Post(':id/schedule')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOkResponse({ type: NotificationCampaignResponseEnvelopeDto })
  schedule(
    @CurrentUser('sub') actorId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Param('id') id: string,
    @Body() body: ScheduleNotificationCampaignDto,
  ) {
    return this.campaigns.schedule(actorId, key, id, body);
  }

  @Post(':id/cancel')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOkResponse({ type: NotificationCampaignResponseEnvelopeDto })
  cancel(
    @CurrentUser('sub') actorId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Param('id') id: string,
    @Body() body: CancelNotificationCampaignDto,
  ) {
    return this.campaigns.cancel(actorId, key, id, body.expectedRevision);
  }

  @Get()
  @ApiOkResponse({ type: NotificationCampaignListResponseEnvelopeDto })
  list(@Query() query: QueryNotificationCampaignDto) {
    return this.campaigns.list(query.status, query.page, query.limit);
  }

  @Get(':id')
  @ApiOkResponse({ type: NotificationCampaignResponseEnvelopeDto })
  get(@Param('id') id: string) {
    return this.campaigns.get(id);
  }
}
