import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

/** 中国大陆手机号，与 SmsCodeService.normalizePhone 保持一致。 */
export const PHONE_PATTERN = /^1[3-9]\d{9}$/;

export class SendSmsCodeDto {
  @IsString()
  @Matches(PHONE_PATTERN, { message: '请填写正确的 11 位手机号' })
  phone!: string;
}

export class SmsLoginDto {
  @IsString()
  @Matches(PHONE_PATTERN, { message: '请填写正确的 11 位手机号' })
  phone!: string;

  @IsString()
  @Matches(/^\d{6}$/, { message: '验证码是 6 位数字' })
  code!: string;
}

export class SmsRegisterDto {
  @IsString()
  @MinLength(16)
  @MaxLength(4096)
  registerTicket!: string;

  @IsString()
  @Matches(/^\d{6}$/, { message: '请填写 6 位数字邀请码完成注册' })
  inviteCode!: string;

  /** 昵称只在未注册时提交，1–32 位且不含空白字符。 */
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  @Matches(/^\S{1,32}$/s, { message: '昵称格式不正确' })
  nickname!: string;

  /** 登录密码：6–64 位且不含空白字符。 */
  @IsString()
  @MinLength(6)
  @MaxLength(64)
  @Matches(/^\S{6,64}$/, { message: '密码需为 6–64 位且不含空格' })
  password!: string;

  /** 确认密码：必须与 password 一致，服务端同样校验。 */
  @IsString()
  @MinLength(6)
  @MaxLength(64)
  passwordConfirm!: string;
}
