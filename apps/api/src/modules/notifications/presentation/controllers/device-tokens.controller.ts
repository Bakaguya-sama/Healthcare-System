import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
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
import { CurrentUser } from '../../../../core/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../../../core/guards/jwt-auth.guard';
import { DeviceTokenService } from '../../application/services/device-token.service';
import {
  DeviceListResponseDto,
  DeviceRegistrationResponseDto,
  RegisterDeviceTokenDto,
} from '../dto/device-token.dto';
import { PageQueryDto } from '../../../../common/pagination/pagination.dto';

@ApiTags('notification-devices')
@ApiBearerAuth()
@Controller('notifications/devices')
@UseGuards(JwtAuthGuard)
export class DeviceTokensController {
  constructor(private readonly devices: DeviceTokenService) {}

  @Post()
  @ApiCreatedResponse({ type: DeviceRegistrationResponseDto })
  register(
    @CurrentUser('sub') userId: string,
    @Body() body: RegisterDeviceTokenDto,
    @CurrentUser('sid') sessionId?: string,
  ) {
    return this.devices.register(userId, body, sessionId);
  }

  @Get()
  @ApiOkResponse({ type: DeviceListResponseDto })
  list(@CurrentUser('sub') userId: string, @Query() query: PageQueryDto) {
    return this.devices.list(userId, query.page, query.limit);
  }

  @Delete(':id')
  @ApiHeader({
    name: 'X-Device-Version',
    required: true,
    description: 'Device version returned by register or list',
  })
  remove(
    @CurrentUser('sub') userId: string,
    @Param('id') deviceId: string,
    @Headers('x-device-version') version?: string,
  ) {
    return this.devices.remove(userId, deviceId, version);
  }
}
