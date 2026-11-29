import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

/** 账号规则与预览身份一致：字母、数字、点、下划线、中划线，1-64 位。 */
export class PasswordLoginDto {
  @IsString()
  @Matches(/^[A-Za-z0-9._-]{1,64}$/, { message: '账号或密码不正确' })
  account!: string;

  @IsString()
  @MinLength(1, { message: '账号或密码不正确' })
  @MaxLength(64, { message: '账号或密码不正确' })
  password!: string;
}
