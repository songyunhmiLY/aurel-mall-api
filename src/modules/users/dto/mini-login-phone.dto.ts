import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

/**
 * 小程序一键登录（第一阶段）：wx.login 的 code + 手机号验证的 code + 可选昵称。
 * 微信登录与手机号绑定在同一个用户点按中完成（open-type=getRealtimePhoneNumber）。
 * 邀请码不在这里提交：全新用户返回注册凭证填邀请码完成注册；
 * 已注册手机号返回认领凭证，凭短信验证码证明本人后登录既有账号。
 */
export class MiniLoginPhoneDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  code!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(256)
  phoneCode!: string;

  /** 昵称快速填入；为空则用默认昵称。 */
  @IsOptional()
  @IsString()
  @Matches(/^\S{1,32}$/s, { message: '昵称格式不正确' })
  nickname?: string;
}
