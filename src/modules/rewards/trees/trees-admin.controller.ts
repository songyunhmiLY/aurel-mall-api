import { BadRequestException, Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { AdminJwtGuard } from '../../../common/auth/admin-jwt.guard';
import type { AdminPrincipal } from '../../../common/auth/admin-principal';
import { CurrentAdmin } from '../../../common/auth/current-admin.decorator';
import { parseRouteId } from '../../../common/http/parse-id';
import { MoveTreeDto, SeatTreeDto } from './dto/tree-ops.dto';
import { TreesAdminService } from './trees-admin.service';

/**
 * 市场树管理操作。移动与摘除共用同一套校验和落库，摘除只是把挡位置的
 * 整棵子树移到新上级腾出空位，不删任何数据；手动入座允许免报单入座。
 */
@Controller('admin/network-tree')
@UseGuards(AdminJwtGuard)
export class TreesAdminController {
  constructor(private readonly treesAdmin: TreesAdminService) {}

  @Get('lookup')
  async lookup(@Query('query') query?: string) {
    return this.treesAdmin.lookup(query ?? '');
  }

  @Get('move-preview')
  movePreview(@Query('source') source?: string, @Query('target') target?: string) {
    return this.treesAdmin.previewMove(parseRequiredId(source, 'source'), parseRequiredId(target, 'target'));
  }

  @Get('seat-preview')
  seatPreview(@Query('userId') userId?: string, @Query('target') target?: string) {
    return this.treesAdmin.previewSeat(parseRequiredId(userId, 'userId'), parseRequiredId(target, 'target'));
  }

  @Post('move')
  @HttpCode(200)
  move(@CurrentAdmin() admin: AdminPrincipal, @Body() body: MoveTreeDto) {
    return this.treesAdmin.move(
      admin.id,
      parseRouteId(body.sourceUserId),
      parseRouteId(body.targetUserId),
      body.opType === 'remove' ? 'remove' : 'move',
    );
  }

  @Post('seat')
  @HttpCode(200)
  seat(@CurrentAdmin() admin: AdminPrincipal, @Body() body: SeatTreeDto) {
    return this.treesAdmin.seat(admin.id, parseRouteId(body.userId), parseRouteId(body.targetUserId));
  }
}

function parseRequiredId(raw: string | undefined, field: string): bigint {
  if (!raw || raw.trim() === '') {
    throw new BadRequestException(`${field} 不能为空`);
  }
  return parseRouteId(raw);
}
