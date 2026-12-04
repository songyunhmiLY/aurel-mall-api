import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { MiniProgramTokenGuard } from '../../common/auth/mini-program-token.guard';
import type { UserPrincipal } from '../../common/auth/user-principal';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UsersService } from './users.service';

/** 微信端个人资料维护：目前只有昵称（配合小程序 input type=nickname 快速填入）。 */
@Controller('me')
@UseGuards(MiniProgramTokenGuard)
export class ProfileController {
  constructor(private readonly users: UsersService) {}

  @Post('profile')
  @HttpCode(200)
  update(@CurrentUser() user: UserPrincipal, @Body() body: UpdateProfileDto) {
    return this.users.updateProfile(user.id, body.nickname);
  }
}
