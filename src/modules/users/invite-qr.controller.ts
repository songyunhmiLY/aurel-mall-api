import { BadRequestException, Controller, Get, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { MiniProgramTokenGuard } from '../../common/auth/mini-program-token.guard';
import type { UserPrincipal } from '../../common/auth/user-principal';
import { UsersService } from './users.service';
import { WechatMiniClient } from './wechat-mini.client';

@Controller('me')
@UseGuards(MiniProgramTokenGuard)
export class InviteQrController {
  constructor(
    private readonly users: UsersService,
    private readonly wechat: WechatMiniClient,
  ) {}

  @Get('invite-qr')
  async qrcode(@CurrentUser() user: UserPrincipal): Promise<{ image: string }> {
    const code = await this.users.inviteCodeOf(user.id);
    if (!code) {
      throw new BadRequestException('还没有邀请码');
    }
    return { image: await this.wechat.createInviteQrCode(code) };
  }
}
