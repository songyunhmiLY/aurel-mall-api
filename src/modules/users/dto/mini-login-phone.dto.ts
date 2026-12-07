import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

/**
 * 小程序一键登录（两阶段的第一阶段）：wx.login 的 code + 手机号快速验证的 code + 可选昵称。
 * 微信登录与手机号绑定在同一个用户点按中完成（open-type=getPhoneNumber）。
 * 邀请码不在这里提交：新用户返回注册凭证，到注册页填写邀请码完成注册。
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
