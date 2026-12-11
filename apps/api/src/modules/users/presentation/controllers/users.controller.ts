import {
  Controller,
  Get,
  Patch,
  Param,
  Body,
  UseGuards,
  UseInterceptors,
  Delete,
  UploadedFiles,
  Query,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiConflictResponse,
} from '@nestjs/swagger';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { UsersService } from '../../application/services/users.service';
import { UpdateUserDto } from '../dto/users/update-user.dto';
import { JwtAuthGuard } from '../../../../core/guards/jwt-auth.guard';
import { RolesGuard } from '../../../../core/guards/roles.guard';
import { Roles } from '../../../../core/decorators/roles.decorator';
import { CurrentUser } from '../../../../core/decorators/current-user.decorator';
import { Public } from '../../../../core/decorators/public.decorator';
import { UserRole } from '../../../../core/domain/user.enums';
import { DoctorPrefillData } from '../dto/doctors/doctor-prefill.dto';
import { QueryDoctorsDto } from '../dto/doctors/query-doctors.dto';
import { DoctorDirectoryService } from '../../application/services/doctors/doctor-directory.service';
import { QueryUsersDto } from '../dto/users/query-users.dto';
import { QueryFamilyCompanionContactsDto } from '../dto/users/query-family-companion-contacts.dto';
import { SearchFamilyCompanionContacts } from '../../application/use-cases/search-family-companion-contacts.use-case';

@ApiTags('users')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('users')
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly doctorDirectory: DoctorDirectoryService,
    private readonly searchFamilyCompanionContactsUseCase: SearchFamilyCompanionContacts,
  ) {}

  @Get()
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Admin: lấy danh sách tất cả users' })
  findAll() {
    return this.usersService.findAll();
  }

  @Get('search')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Admin: tìm kiếm users có phân trang' })
  findAllPaged(@Query() query: QueryUsersDto) {
    return this.usersService.findAllPaged(query);
  }

  @Get('family-companion/contacts')
  @UseGuards(RolesGuard)
  @Roles(UserRole.PATIENT)
  @ApiOperation({
    summary: 'Tìm Patient đang hoạt động để chọn làm Family Companion',
  })
  searchFamilyCompanionContacts(
    @Query() query: QueryFamilyCompanionContactsDto,
  ) {
    return this.searchFamilyCompanionContactsUseCase.execute(
      query.search,
      query.page,
      query.limit,
    );
  }

  @Get('doctors')
  @ApiOperation({ summary: 'Lấy danh sách bác sĩ' })
  findDoctors() {
    return this.usersService.findDoctors();
  }

  @Get('doctors/search')
  @ApiOperation({ summary: 'Tìm kiếm bác sĩ đã được duyệt (phân trang)' })
  searchDoctors(@Query() query: QueryDoctorsDto) {
    return this.doctorDirectory.searchDoctors(query);
  }

  @Get('doctor/:email')
  @Public() // Mark this endpoint as public
  @ApiOperation({ summary: 'Lấy thông tin bác sĩ dựa vào email' })
  findDoctorByEmail(@Param('email') email: string): Promise<DoctorPrefillData> {
    return this.usersService.findDoctorByEmail(email);
  }

  @Get('me')
  @ApiOperation({ summary: 'Lấy thông tin tài khoản hiện tại' })
  getMe(@CurrentUser('sub') userId: string) {
    return this.usersService.findById(userId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Lấy thông tin user theo ID' })
  findOne(@Param('id') id: string) {
    return this.usersService.findById(id);
  }

  @Patch('me')
  @ApiOkResponse({ description: 'Updated profile' })
  @ApiConflictResponse({ description: 'Profile changed. Reload before saving' })
  @ApiOperation({ summary: 'Cập nhật thông tin tài khoản hiện tại' })
  @UseInterceptors(
    FileFieldsInterceptor([{ name: 'newFilesToUpload', maxCount: 10 }]),
  )
  updateMe(
    @CurrentUser('sub') userId: string,
    @Body() dto: UpdateUserDto,
    @UploadedFiles() files: { newFilesToUpload?: Express.Multer.File[] },
  ) {
    return this.usersService.update(userId, dto, files?.newFilesToUpload);
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Admin: vô hiệu hoá tài khoản' })
  deactivate(@Param('id') id: string) {
    return this.usersService.deactivate(id);
  }
}
