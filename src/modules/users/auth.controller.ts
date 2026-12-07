import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { MiniProgramTokenGuard } from '../../common/auth/mini-program-token.guard';
import type { UserPrincipal } from '../../common/auth/user-principal';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { MiniLoginDto } from './dto/mini-login.dto';
import { MiniLoginPhoneDto } from './dto/mini-login-phone.dto';
import { MiniRegisterDto } from './dto/mini-register.dto';
import { MiniPhoneDto } from './dto/mini-phone.dto';
import { PasswordLoginDto } from './dto/password-login.dto';
import { PreviewLoginDto } from './dto/preview-login.dto';
import { PreviewAuthEnabledGuard } from './preview-auth.guard';
import { UsersService } from './users.service';

@Controller('auth')
export class AuthController {
  constructor(private readonly users: UsersService) {}

  @Post('mini/login')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  miniLogin(@Body() body: MiniLoginDto) {
    return this.users.loginWithMiniProgram(body.code);
  }

  /** 一键登录（第一阶段）：手机号必选；新用户返回注册凭证，老用户直接返回会话。 */
  @Post('mini/login-phone')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  miniLoginPhone(@Body() body: MiniLoginPhoneDto) {
    return this.users.loginOrRegisterWithPhone(body.code, body.phoneCode, body.nickname);
  }

  /** 注册（第二阶段）：注册凭证 + 邀请码，完成建号与邀请绑定。 */
  @Post('mini/register')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  miniRegister(@Body() body: MiniRegisterDto) {
    return this.users.registerWithTicket(body.registerTicket, body.inviteCode);
  }

  @Post('preview/login')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @UseGuards(PreviewAuthEnabledGuard)
  previewLogin(@Body() body: PreviewLoginDto) {
    return this.users.loginPreview(body.subject);
  }

  @Post('password/login')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  passwordLogin(@Body() body: PasswordLoginDto) {
    return this.users.loginWithPassword(body.account, body.password);
  }

  @Post('mini/phone')
  @HttpCode(200)
  @UseGuards(MiniProgramTokenGuard)
  bindPhone(@CurrentUser() user: UserPrincipal, @Body() body: MiniPhoneDto) {
    return this.users.bindWechatPhone(user.id, body.code);
  }
}
