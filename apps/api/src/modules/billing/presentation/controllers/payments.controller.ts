import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Ip,
  Optional,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiHeader,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { renderMobileDeepLinkBridgeHtml } from '../../../../common/http/mobile-deep-link-bridge';
import { PaymentRefundService } from '../../application/services/payment-refund.service';
import { RefundReasonDto, RefundSummaryDto } from '../dto/payment-refund.dto';
import { CurrentUser } from '../../../../core/decorators/current-user.decorator';
import { Roles } from '../../../../core/decorators/roles.decorator';
import { JwtAuthGuard } from '../../../../core/guards/jwt-auth.guard';
import { RolesGuard } from '../../../../core/guards/roles.guard';
import { UserRole } from '../../../../core/domain/user.enums';
import { PaymentOrderService } from '../../application/services/payment-order.service';
import { projectPaymentOrder } from '../../application/services/payment-order-view';
import { PatientPaymentOrderReadService } from '../../application/services/patient-payment-order-read.service';
import { CreatePaymentOrderDto } from '../dto/payment.dto';
import {
  CreatePaymentOrderResponseDto,
  PatientPaymentOrderPageDto,
  PatientPaymentOrderDetailDto,
  QueryPatientPaymentOrdersDto,
} from '../dto/patient-payment-order-read.dto';

@ApiTags('billing-payments')
@Controller('billing/payments')
export class PaymentsController {
  constructor(
    private readonly payments: PaymentOrderService,
    private readonly patientReads: PatientPaymentOrderReadService,
    @Optional() private readonly config?: ConfigService,
    @Optional() private readonly refunds?: PaymentRefundService,
  ) {}

  @Post('orders')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiCreatedResponse({ type: CreatePaymentOrderResponseDto })
  @ApiConflictResponse({
    description:
      'BILLING_ORDER_ALREADY_OPEN (details.orderId), BILLING_IDEMPOTENCY_CONFLICT or a plan change already scheduled',
    schema: { $ref: '#/components/schemas/ErrorResponse' },
  })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.PATIENT)
  async create(
    @CurrentUser('sub') userId: string,
    @Body() dto: CreatePaymentOrderDto,
    @Headers('idempotency-key') key: string,
    @Ip() ip: string,
  ) {
    const { order, ...checkout } = await this.payments.create(
      userId,
      dto.planId,
      key,
      ip,
    );
    return { order: projectPaymentOrder(order), ...checkout };
  }

  @Get('orders')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List the current Patient payment-order history' })
  @ApiOkResponse({ type: PatientPaymentOrderPageDto })
  @ApiBadRequestResponse({ description: 'Invalid status or pagination query' })
  @ApiUnauthorizedResponse({ description: 'Bearer token is required' })
  @ApiForbiddenResponse({ description: 'Patient role is required' })
  @ApiServiceUnavailableResponse({
    description: 'An immutable payment-order snapshot is corrupt',
  })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.PATIENT)
  list(
    @CurrentUser('sub') userId: string,
    @Query() query: QueryPatientPaymentOrdersDto,
  ) {
    return this.patientReads.list(userId, query);
  }

  @Post('orders/:id/cancel')
  @ApiCreatedResponse({ type: PatientPaymentOrderDetailDto })
  @ApiResponse({
    status: 404,
    description: 'No cancellable payment order belongs to the Patient',
  })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.PATIENT)
  async cancel(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    const order = await this.payments.cancel(userId, id);
    return projectPaymentOrder(order);
  }

  @Post('orders/:id/refunds')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiCreatedResponse({ type: RefundSummaryDto })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.PATIENT)
  requestRefund(
    @CurrentUser('sub') actor: string,
    @Param('id') id: string,
    @Headers('idempotency-key') key: string,
    @Body() body: RefundReasonDto,
  ) {
    return this.refunds!.request(actor, id, key, body.reason);
  }

  @Get('orders/:id')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Read one owner-scoped Patient payment order safely',
  })
  @ApiOkResponse({ type: PatientPaymentOrderDetailDto })
  @ApiResponse({
    status: 400,
    description: 'Invalid payment order identifier',
    schema: { $ref: '#/components/schemas/ErrorResponse' },
  })
  @ApiResponse({
    status: 401,
    description: 'Bearer token is required',
    schema: { $ref: '#/components/schemas/ErrorResponse' },
  })
  @ApiResponse({
    status: 403,
    description: 'Patient role is required',
    schema: { $ref: '#/components/schemas/ErrorResponse' },
  })
  @ApiResponse({
    status: 404,
    description: 'Payment order is missing or belongs to another Patient',
    schema: { $ref: '#/components/schemas/ErrorResponse' },
  })
  @ApiResponse({
    status: 503,
    description: 'An immutable payment-order snapshot is corrupt',
    schema: { $ref: '#/components/schemas/ErrorResponse' },
  })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.PATIENT)
  get(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.patientReads.get(userId, id);
  }

  // Browser return is display-only. IPN remains the sole payment authority.
  @Get('vnpay/return')
  @HttpCode(200)
  returnFromVnpay(
    @Req() req?: Request,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const acceptHeader = req?.headers?.accept ?? '';
    if (
      res &&
      acceptHeader.includes('text/html') &&
      !acceptHeader.includes('application/json')
    ) {
      const deepLink =
        this.config?.get<string>('VNPAY_MOBILE_RETURN_DEEP_LINK')?.trim() ||
        'healthcare://premium?vnpay=return';
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return renderMobileDeepLinkBridgeHtml({
        targetUrl: deepLink,
        title: 'Đang xác minh giao dịch VNPAY / Verifying VNPAY Payment',
        subtitle:
          'Giao dịch đang được hệ thống kiểm tra tự động qua cổng VNPAY. Trạng thái cuối cùng sẽ cập nhật trong ứng dụng. / Your payment is being verified via VNPAY IPN. Final status will update in the app.',
        buttonLabel: 'Quay lại ứng dụng Healthcare / Return to Healthcare App',
      });
    }
    return {
      status: 'payment_verification_pending',
      message:
        'Payment is being verified. The signed VNPAY IPN determines the final order status.',
    };
  }
  // VNPAY invokes its server-to-server IPN endpoint with a signed GET query.
  @Get('vnpay/ipn')
  @HttpCode(200)
  ipn(@Req() request: Request) {
    return this.payments.handleIpn(
      request.query as Record<string, string | undefined>,
    );
  }
}
