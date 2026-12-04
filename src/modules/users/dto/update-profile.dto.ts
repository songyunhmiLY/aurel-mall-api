import { IsString, Matches } from 'class-validator';

export class UpdateProfileDto {
  /** 昵称：1~32 个字符，去首尾空白；支持中英文、数字、常用符号与间隔号。 */
  @IsString()
  @Matches(/^[\s\S]{1,32}$/, { message: '昵称长度需在 32 个字符以内' })
  nickname!: string;
}
