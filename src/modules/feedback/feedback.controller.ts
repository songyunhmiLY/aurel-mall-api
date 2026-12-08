import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { AdminJwtGuard } from '../../common/auth/admin-jwt.guard';
import { CurrentAdmin } from '../../common/auth/current-admin.decorator';
import type { AdminPrincipal } from '../../common/auth/admin-principal';
import { OptionalMiniProgramTokenGuard } from '../../common/auth/optional-mini-program-token.guard';
import type { UserPrincipal } from '../../common/auth/user-principal';
import { CreateFeedbackDto, HandleFeedbackDto } from './dto/feedback.dto';
import { FeedbackService } from './feedback.service';

type UserRequest = Request & { user?: UserPrincipal };

@Controller('feedback')
@UseGuards(OptionalMiniProgramTokenGuard)
export class FeedbackController {
  constructor(private readonly feedback: FeedbackService) {}

  /** 游客和登录用户均可提交；携带有效 token 时记录用户 id。 */
  @Post()
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  submit(@Body() dto: CreateFeedbackDto, @Req() request: UserRequest) {
    return this.feedback.submit(dto.content, dto.contact, request.user?.id);
  }
}

@Controller('admin/feedback')
@UseGuards(AdminJwtGuard)
export class AdminFeedbackController {
  constructor(private readonly feedback: FeedbackService) {}

  @Get()
  list(
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.feedback.list({ status, search, page, pageSize });
  }

  @Get('unread-count')
  unreadCount() {
    return this.feedback.list({ pageSize: '1' }).then((result) => ({ count: result.unreadCount }));
  }

  @Get(':id')
  detail(@Param('id') id: string, @CurrentAdmin() admin: AdminPrincipal) {
    return this.feedback.detail(id, admin.id);
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    return this.feedback.remove(id);
  }

  @Post(':id/handle')
  @HttpCode(200)
  handle(
    @Param('id') id: string,
    @Body() dto: HandleFeedbackDto,
    @CurrentAdmin() admin: AdminPrincipal,
  ) {
    return this.feedback.handle(id, dto.handledBy, dto.handlingNote, admin.id);
  }
}
