import {
  Body,
  Controller,
  Get,
  Headers,
  Optional,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { PaymentRefundService } from '../../application/services/payment-refund.service';
import { RefundReasonDto, RefundSummaryDto } from '../dto/payment-refund.dto';
import { CurrentUser } from '../../../../core/decorators/current-user.decorator';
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
  constructor(
    private readonly reads: AdminPaymentOrderReadService,
    @Optional() private readonly refunds?: PaymentRefundService,
  ) {}

  @Get()
  @ApiOkResponse({ type: AdminPaymentOrderPageDto })
  list(@Query() query: QueryAdminPaymentOrdersDto) {
    return this.reads.list(query);
  }

  @Post(':id/refund/approve')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiCreatedResponse({ type: RefundSummaryDto })
  approveRefund(
    @CurrentUser('sub') actor: string,
    @Param('id') id: string,
    @Headers('idempotency-key') key: string,
  ) {
    return this.refunds!.decide(actor, id, key, 'approve');
  }

  @Post(':id/refund/reject')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiCreatedResponse({ type: RefundSummaryDto })
  rejectRefund(
    @CurrentUser('sub') actor: string,
    @Param('id') id: string,
    @Headers('idempotency-key') key: string,
    @Body() body: RefundReasonDto,
  ) {
    return this.refunds!.decide(actor, id, key, 'reject', body.reason);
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
