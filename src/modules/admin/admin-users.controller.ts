import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { AdminJwtGuard } from '../../common/auth/admin-jwt.guard';
import type { AdminPrincipal } from '../../common/auth/admin-principal';
import { CurrentAdmin } from '../../common/auth/current-admin.decorator';
import { parsePage, parsePageSize, parseRouteId } from '../../common/http/parse-id';
import { CreateBlankUserDto } from './dto/create-blank-user.dto';
import { AdminUsersService } from './admin-users.service';

/** 积分下限按「分」传，必须是整数；缺省或非法时不加这个条件。 */
function parseFenBound(value: string | undefined): bigint | undefined {
  const text = value?.trim();
  if (!text || !/^\d+$/.test(text)) return undefined;
  return BigInt(text);
}

@Controller('admin/users')
@UseGuards(AdminJwtGuard)
export class AdminUsersController {
  constructor(private readonly users: AdminUsersService) {}

  @Get()
  list(
    @Query('id') id?: string,
    @Query('nickname') nickname?: string,
    @Query('phone') phone?: string,
    @Query('minPointsFen') minPointsFen?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.users.list({
      id: id === undefined || id.trim() === '' ? undefined : parseRouteId(id.trim()),
      nickname: nickname?.trim() || undefined,
      phone: phone?.trim() || undefined,
      minPointsFen: parseFenBound(minPointsFen),
      page: parsePage(page),
      pageSize: parsePageSize(pageSize),
    });
  }

  @Get(':id')
  detail(@Param('id') id: string) {
    return this.users.get(parseRouteId(id));
  }

  @Get(':id/kyc')
  kyc(@Param('id') id: string) {
    return this.users.getKyc(parseRouteId(id));
  }

  @Post('blank')
  @HttpCode(200)
  createBlank(@CurrentAdmin() admin: AdminPrincipal, @Body() body: CreateBlankUserDto) {
    return this.users.createBlank(admin.id, body);
  }

  /** 删除后台创建的空白用户（无订单、无下级等校验在服务层）。 */
  @Post(':id/delete-blank')
  @HttpCode(200)
  deleteBlank(@CurrentAdmin() admin: AdminPrincipal, @Param('id') id: string) {
    return this.users.deleteBlank(admin.id, parseRouteId(id));
  }

  @Post(':id/disable')
  @HttpCode(200)
  disable(@Param('id') id: string) {
    return this.users.disable(parseRouteId(id));
  }

  @Post(':id/enable')
  @HttpCode(200)
  enable(@Param('id') id: string) {
    return this.users.enable(parseRouteId(id));
  }
}
