import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';

/** 后台创建空白用户。昵称缺省时取「邀请者昵称+占座」；指定市场节点时免报单入座。 */
export class CreateBlankUserDto {
  @Matches(/^\d+$/, { message: '邀请者编号不正确' })
  inviterId!: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9._-]{1,64}$/, {
    message: '登录账号只能是字母、数字、点、下划线、中划线，1-64 位',
  })
  account?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64, { message: '昵称不能超过 64 个字符' })
  nickname?: string;

  @IsOptional()
  @IsString()
  @Matches(/^.{6,64}$/, { message: '密码长度须在 6-64 位之间' })
  password?: string;

  @IsOptional()
  @Matches(/^\d+$/, { message: '目标市场编号不正确' })
  seatTargetUserId?: string;
}
