import { Controller, Get, Post, UseGuards } from '@nestjs/common';
import { MiniProgramTokenGuard } from '../../../common/auth/mini-program-token.guard';
import { OptionalMiniProgramTokenGuard } from '../../../common/auth/optional-mini-program-token.guard';
import type { UserPrincipal } from '../../../common/auth/user-principal';
import { CurrentUser } from '../../../common/auth/current-user.decorator';
import { RedPacketAdminService } from './red-packet-admin.service';
import { RedPacketService } from './red-packet.service';

@Controller('me/welfare')
export class WelfareController {
  constructor(
    private readonly redPackets: RedPacketService,
    private readonly admin: RedPacketAdminService,
  ) {}

  @Get()
  @UseGuards(MiniProgramTokenGuard)
  status(@CurrentUser() user: UserPrincipal) {
    return this.redPackets.statusFor(user.id);
  }

  /** 首页福利入口文案：公开只读，游客也能看。 */
  @Get('entry')
  @UseGuards(OptionalMiniProgramTokenGuard)
  entry() {
    return this.admin.getEntry();
  }

  @Post('signups')
  @UseGuards(MiniProgramTokenGuard)
  signup(@CurrentUser() user: UserPrincipal) {
    return this.redPackets.signup(user.id);
  }
}
