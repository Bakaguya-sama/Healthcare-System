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
  ApiTags,
  ApiOkResponse,
  ApiCreatedResponse,
  ApiHeader,
} from '@nestjs/swagger';
import { CurrentUser } from '../../../../core/decorators/current-user.decorator';
import { Roles } from '../../../../core/decorators/roles.decorator';
import { JwtAuthGuard } from '../../../../core/guards/jwt-auth.guard';
import { RolesGuard } from '../../../../core/guards/roles.guard';
import { AdminRoles } from '../../../../core/decorators/admin-roles.decorator';
import { AdminRolesGuard } from '../../../../core/guards/admin-roles.guard';
import { AdminRole, UserRole } from '../../../../core/domain/user.enums';
import { PlanAdministrationService } from '../../application/services/plan-administration.service';
import {
  AdminPlanDto,
  AdminPlanPageDto,
} from '../dto/admin-billing-response.dto';
import {
  CreatePlanDraftDto,
  UpdatePlanDraftDto,
  QueryAdminPlansDto,
} from '../dto/plan.dto';
@ApiTags('billing-plans')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, AdminRolesGuard)
@Roles(UserRole.ADMIN)
@AdminRoles(AdminRole.SUPER_ADMIN)
@Controller('admin/billing/plans')
export class PlansController {
  constructor(private readonly plans: PlanAdministrationService) {}
  @Get()
  @ApiOkResponse({ type: AdminPlanPageDto })
  list(@Query() query: QueryAdminPlansDto) {
    return this.plans.list(query);
  }
  @Get(':id')
  @ApiOkResponse({ type: AdminPlanDto })
  get(@Param('id') id: string) {
    return this.plans.get(id);
  }
  @Patch(':id')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOkResponse({ type: AdminPlanDto })
  update(
    @CurrentUser('sub') adminId: string,
    @Headers('idempotency-key') key: string,
    @Param('id') id: string,
    @Body() dto: UpdatePlanDraftDto,
  ) {
    return this.plans.execute(adminId, key, {
      action: 'draft_update',
      id,
      input: dto,
    });
  }
  @Post('drafts')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiCreatedResponse({ type: AdminPlanDto })
  async create(
    @CurrentUser('sub') adminId: string,
    @Headers('idempotency-key') key: string,
    @Body() dto: CreatePlanDraftDto,
  ) {
    return this.plans.execute(adminId, key, {
      action: 'draft_create',
      input: { ...dto, currency: dto.currency ?? 'VND' },
    });
  }
  @Post('deploy-defaults')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiCreatedResponse({ type: AdminPlanDto, isArray: true })
  async deployDefaults(
    @CurrentUser('sub') adminId: string,
    @Headers('idempotency-key') key: string,
  ) {
    return this.plans.execute(adminId, key, { action: 'deploy_defaults' });
  }
  @Post(':id/publish')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiCreatedResponse({ type: AdminPlanDto })
  async publish(
    @CurrentUser('sub') adminId: string,
    @Headers('idempotency-key') key: string,
    @Param('id') id: string,
  ) {
    return this.plans.execute(adminId, key, { action: 'publish', id });
  }
  @Post(':id/retire')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiCreatedResponse({ type: AdminPlanDto })
  async retire(
    @CurrentUser('sub') adminId: string,
    @Headers('idempotency-key') key: string,
    @Param('id') id: string,
  ) {
    return this.plans.execute(adminId, key, { action: 'retire', id });
  }
}
