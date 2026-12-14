import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AdminRoles } from '../../../../core/decorators/admin-roles.decorator';
import { Roles } from '../../../../core/decorators/roles.decorator';
import { AdminRole, UserRole } from '../../../../core/domain/user.enums';
import { AdminRolesGuard } from '../../../../core/guards/admin-roles.guard';
import { JwtAuthGuard } from '../../../../core/guards/jwt-auth.guard';
import { RolesGuard } from '../../../../core/guards/roles.guard';
import { AdminPaymentOrderReadService } from '../../application/services/admin-payment-order-read.service';
import {
  AdminOrderDetailDto,
  AdminPaymentOrderPageDto,
  QueryAdminPaymentOrdersDto,
} from '../dto/admin-billing-response.dto';

@ApiTags('admin-billing-orders')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, AdminRolesGuard)
@Roles(UserRole.ADMIN)
@AdminRoles(AdminRole.SUPER_ADMIN)
@Controller('admin/billing/orders')
export class AdminBillingOrdersController {
  constructor(private readonly reads: AdminPaymentOrderReadService) {}

  @Get()
  @ApiOkResponse({ type: AdminPaymentOrderPageDto })
  list(@Query() query: QueryAdminPaymentOrdersDto) {
    return this.reads.list(query);
  }

  @Get(':id')
  @ApiOkResponse({ type: AdminOrderDetailDto })
  @ApiNotFoundResponse({ description: 'Payment order not found' })
  @ApiServiceUnavailableResponse({
    description: 'BILLING_PROJECTION_UNAVAILABLE',
  })
  get(@Param('id') id: string) {
    return this.reads.get(id);
  }
}
