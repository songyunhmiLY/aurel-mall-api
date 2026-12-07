import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

/**
 * 小程序注册（两阶段的第二阶段）：注册凭证来自一键登录返回（15 分钟有效），
 * 邀请码必填——系统不存在没有邀请人的用户。
 */
export class MiniRegisterDto {
  @IsString()
  @MinLength(16)
  @MaxLength(4096)
  registerTicket!: string;

  @IsString()
  @Matches(/^\d{6}$/, { message: '请填写 6 位数字邀请码完成注册' })
  inviteCode!: string;
}
