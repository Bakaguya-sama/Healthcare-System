import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Patch,
  Delete,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { AiFeedbacksService } from '../../application/feedback/ai-feedbacks.service';
import {
  CreateAiFeedbackDto,
  UpdateAiFeedbackDto,
  QueryAiFeedbackDto,
} from './create-ai-feedback.dto';
import { JwtAuthGuard } from '../../../../core/guards/jwt-auth.guard';
import { CurrentUser } from '../../../../core/decorators/current-user.decorator';
import { Roles } from '../../../../core/decorators/roles.decorator';
import { RolesGuard } from '../../../../core/guards/roles.guard';
import type { UserPayload } from '../../../authentication/public-api';
import { UserRole } from '../../../../core/domain/user.enums';

@ApiTags('AI Feedbacks')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('ai-feedbacks')
export class AiFeedbacksController {
  constructor(private readonly aiFeedbacksService: AiFeedbacksService) {}

  @Post()
  async create(
    @CurrentUser() user: UserPayload,
    @Body() createDto: CreateAiFeedbackDto,
  ) {
    return this.aiFeedbacksService.create(user.id, createDto);
  }

  @Get('my-feedbacks')
  async getMyFeedbacks(
    @CurrentUser() user: UserPayload,
    @Query() query: QueryAiFeedbackDto,
  ) {
    return this.aiFeedbacksService.findByPatientId(user.id, query);
  }

  @Get('conversation/:conversationId')
  async getConversationFeedbacks(
    @CurrentUser() user: UserPayload,
    @Param('conversationId') conversationId: string,
    @Query() query: QueryAiFeedbackDto,
  ) {
    return this.aiFeedbacksService.findByConversationId(
      conversationId,
      query,
      user.id,
    );
  }

  @Get('conversation/:conversationId/stats')
  async getConversationStats(@Param('conversationId') conversationId: string) {
    return this.aiFeedbacksService.getFeedbackCount(conversationId);
  }

  @Get()
  @Roles(UserRole.ADMIN)
  async getAllFeedbacks(
    @CurrentUser() user: UserPayload,
    @Query() query: QueryAiFeedbackDto,
  ) {
    return this.aiFeedbacksService.findAll(query, user.id);
  }

  @Get(':id')
  async getFeedback(
    @CurrentUser() user: UserPayload,
    @Param('id') feedbackId: string,
  ) {
    return this.aiFeedbacksService.findByIdAndUserId(feedbackId, user.id);
  }

  @Patch(':id')
  async updateFeedback(
    @CurrentUser() user: UserPayload,
    @Param('id') feedbackId: string,
    @Body() updateDto: UpdateAiFeedbackDto,
  ) {
    return this.aiFeedbacksService.update(feedbackId, user.id, updateDto);
  }

  @Patch(':id/helpful')
  async markHelpful(
    @CurrentUser() user: UserPayload,
    @Param('id') feedbackId: string,
  ) {
    return this.aiFeedbacksService.markHelpful(feedbackId, user.id);
  }

  @Patch(':id/verify')
  @Roles(UserRole.ADMIN)
  async verifyFeedback(
    @CurrentUser() user: UserPayload,
    @Param('id') feedbackId: string,
  ) {
    return this.aiFeedbacksService.verifyFeedback(feedbackId, user.id);
  }

  @Delete(':id')
  async deleteFeedback(
    @CurrentUser() user: UserPayload,
    @Param('id') feedbackId: string,
  ) {
    return this.aiFeedbacksService.delete(feedbackId, user.id);
  }
}
