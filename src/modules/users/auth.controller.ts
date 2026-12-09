import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { MiniProgramTokenGuard } from '../../common/auth/mini-program-token.guard';
import type { UserPrincipal } from '../../common/auth/user-principal';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { MiniClaimCodeDto, MiniClaimDto } from './dto/mini-claim.dto';
import { MiniLoginDto } from './dto/mini-login.dto';
import { MiniLoginPhoneDto } from './dto/mini-login-phone.dto';
import { MiniRegisterDto } from './dto/mini-register.dto';
import { MiniPhoneDto } from './dto/mini-phone.dto';
import { PasswordLoginDto } from './dto/password-login.dto';
import { PreviewLoginDto } from './dto/preview-login.dto';
import { SendSmsCodeDto, SmsLoginDto, SmsRegisterDto } from './dto/sms-code.dto';
import { PreviewAuthEnabledGuard } from './preview-auth.guard';
import { UsersService } from './users.service';

@Controller('auth')
export class AuthController {
  constructor(private readonly users: UsersService) {}

  /** 使用现有令牌恢复并刷新会话，不依赖开发预览身份。 */
  @Get('session')
  @UseGuards(MiniProgramTokenGuard)
  session(@CurrentUser() user: UserPrincipal) {
    return this.users.refreshSession(user.id);
  }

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

  /** 认领（第一阶段）：新微信 + 已注册手机号，按认领凭证向该号码发短信验证码。 */
  @Post('mini/claim-code')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  miniClaimCode(@Body() body: MiniClaimCodeDto) {
    return this.users.sendMiniClaimCode(body.claimTicket);
  }

  /** 认领（第二阶段）：认领凭证 + 短信验证码，验证本人后绑定 openid 到既有账号并登录。 */
  @Post('mini/claim')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  miniClaim(@Body() body: MiniClaimDto) {
    return this.users.claimMiniAccount(body.claimTicket, body.code);
  }

  /** H5 短信登录：发送验证码。通道未配置时返回 503，不影响其他登录方式。 */
  @Post('sms/code')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  sendSmsCode(@Body() body: SendSmsCodeDto) {
    return this.users.sendSmsCode(body.phone);
  }

  /** H5 短信登录（第一阶段）：已注册返回会话；未注册返回注册凭证，同页填邀请码。 */
  @Post('sms/login')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  smsLogin(@Body() body: SmsLoginDto) {
    return this.users.loginWithSmsCode(body.phone, body.code);
  }

  /** H5 短信登录第二阶段：注册凭证 + 昵称 + 邀请码 + 两次密码，建号或补全资料。 */
  @Post('sms/register')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  smsRegister(@Body() body: SmsRegisterDto) {
    return this.users.registerWithSmsTicket(
      body.registerTicket,
      body.inviteCode,
      body.nickname,
      body.password,
      body.passwordConfirm,
    );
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
