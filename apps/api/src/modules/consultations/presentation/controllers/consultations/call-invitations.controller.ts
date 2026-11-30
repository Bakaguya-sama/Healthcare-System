import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../../../../core/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../../../../core/guards/jwt-auth.guard';
import {
  InviteCallDto,
  CallActionDto,
  CallInvitationDto,
} from '../../dto/consultations/call-invitation.dto';
import { CallInvitationsService } from '../../../application/services/consultations/call-invitations.service';

function objectId(value: string) {
  if (!/^[a-f0-9]{24}$/i.test(value))
    throw new BadRequestException('INVALID_CALL_ID');
  return value.toLowerCase();
}

@ApiTags('consultations')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller()
export class CallInvitationsController {
  constructor(private readonly calls: CallInvitationsService) {}

  @Post('consultations/:id/call-invitations')
  @ApiCreatedResponse({ type: CallInvitationDto })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  invite(
    @Param('id') consultationId: string,
    @CurrentUser('sub') userId: string,
    @CurrentUser('sid') sid: string,
    @Headers('idempotency-key') key: string,
    @Body() body: InviteCallDto,
  ) {
    if (!/^[a-zA-Z0-9_.:-]{8,120}$/.test(key ?? ''))
      throw new BadRequestException('INVALID_IDEMPOTENCY_KEY');
    return this.calls.invite(
      objectId(consultationId),
      userId,
      sid,
      body.mode,
      key,
    );
  }

  @Get('consultations/:id/call-invitations/active')
  @ApiOkResponse({
    schema: {
      oneOf: [
        { $ref: '#/components/schemas/CallInvitationDto' },
        { type: 'object', nullable: true, enum: [null] },
      ],
    },
  })
  active(
    @Param('id') consultationId: string,
    @CurrentUser('sub') userId: string,
    @CurrentUser('sid') sid: string,
  ) {
    return this.calls.get(objectId(consultationId), userId, sid);
  }

  @Get('consultations/:id/call-invitations/:callId')
  @ApiOkResponse({ type: CallInvitationDto })
  get(
    @Param('id') consultationId: string,
    @Param('callId') callId: string,
    @CurrentUser('sub') userId: string,
    @CurrentUser('sid') sid: string,
  ) {
    return this.calls.get(
      objectId(consultationId),
      userId,
      sid,
      objectId(callId),
    );
  }

  @Get('call-invitations/:callId')
  @ApiOkResponse({ type: CallInvitationDto })
  getFromPush(
    @Param('callId') callId: string,
    @CurrentUser('sub') userId: string,
    @CurrentUser('sid') sid: string,
  ) {
    return this.calls.getFromPush(objectId(callId), userId, sid);
  }

  @Post('consultations/:id/call-invitations/:callId/actions')
  @ApiCreatedResponse({ type: CallInvitationDto })
  act(
    @Param('id') consultationId: string,
    @Param('callId') callId: string,
    @CurrentUser('sub') userId: string,
    @CurrentUser('sid') sid: string,
    @Body() body: CallActionDto,
  ) {
    return this.calls.act(
      objectId(consultationId),
      objectId(callId),
      userId,
      sid,
      body.action,
    );
  }
}
