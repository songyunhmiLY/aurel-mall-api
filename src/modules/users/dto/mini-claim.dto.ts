import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

/** 认领第一阶段：凭认领凭证向该凭证里的手机号发送短信验证码。 */
export class MiniClaimCodeDto {
  @IsString()
  @MinLength(16)
  @MaxLength(4096)
  claimTicket!: string;
}

/**
 * 认领第二阶段：认领凭证 + 短信验证码。
 * 验证码证明本人后，把微信 openid 绑到该手机号所属的既有账号。
 */
export class MiniClaimDto {
  @IsString()
  @MinLength(16)
  @MaxLength(4096)
  claimTicket!: string;

  @IsString()
  @Matches(/^\d{6}$/, { message: '验证码是 6 位数字' })
  code!: string;
}
