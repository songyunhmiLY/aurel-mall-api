import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { MiniProgramTokenGuard } from '../../common/auth/mini-program-token.guard';
import type { UserPrincipal } from '../../common/auth/user-principal';
import { SetLoginPasswordDto } from './dto/set-login-password.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UsersService } from './users.service';

/** 个人资料维护：小程序昵称，以及 H5 登录密码状态与设置。 */
@Controller('me')
@UseGuards(MiniProgramTokenGuard)
export class ProfileController {
  constructor(private readonly users: UsersService) {}

  @Post('profile')
  @HttpCode(200)
  update(@CurrentUser() user: UserPrincipal, @Body() body: UpdateProfileDto) {
    return this.users.updateProfile(user.id, body.nickname);
  }

  /** H5 设置页读取登录密码是否已设置。 */
  @Get('password')
  passwordStatus(@CurrentUser() user: UserPrincipal) {
    return this.users.hasLoginPassword(user.id).then((set) => ({ set }));
  }

  /** 短信验证后设置或重设 H5 登录密码，返回刷新后的会话。 */
  @Post('password')
  @HttpCode(200)
  setPassword(@CurrentUser() user: UserPrincipal, @Body() body: SetLoginPasswordDto) {
    return this.users.setLoginPassword(user.id, body.code, body.password);
  }
}
