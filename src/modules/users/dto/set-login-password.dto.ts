import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

/** H5 设置/重设登录密码：短信验证码 + 新密码。 */
export class SetLoginPasswordDto {
  @IsString()
  @Matches(/^\d{6}$/, { message: '验证码是 6 位数字' })
  code!: string;

  @IsString()
  @MinLength(6)
  @MaxLength(64)
  @Matches(/^\S{6,64}$/, { message: '密码需为 6–64 位且不含空格' })
  password!: string;
}
