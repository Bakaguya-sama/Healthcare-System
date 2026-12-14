import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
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
import { AdminPaymentHistoryService } from '../../application/services/admin-payment-history.service';
import {
  PaymentHistoryPageDto,
  QueryPaymentHistoryDto,
} from '../dto/admin-payment-history.dto';

@ApiTags('admin-billing-transactions')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, AdminRolesGuard)
@Roles(UserRole.ADMIN)
@AdminRoles(AdminRole.SUPER_ADMIN)
@Controller('admin/billing/transactions')
export class AdminPaymentHistoryController {
  constructor(private readonly history: AdminPaymentHistoryService) {}

  @Get()
  @ApiOkResponse({ type: PaymentHistoryPageDto })
  @ApiBadRequestResponse({ description: 'Invalid payment history filters' })
  @ApiServiceUnavailableResponse({
    description: 'Payment history total is unavailable',
  })
  list(@Query() query: QueryPaymentHistoryDto) {
    return this.history.list(query);
  }
}
