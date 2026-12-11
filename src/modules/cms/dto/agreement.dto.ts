import { IsIn, IsString, MaxLength, MinLength } from 'class-validator';
import {
  AGREEMENT_BODY_MAX,
  AGREEMENT_KINDS,
  AGREEMENT_PLATFORMS,
  AGREEMENT_TITLE_MAX,
} from '../cms.constants';

export class SaveAgreementDto {
  @IsIn([...AGREEMENT_KINDS], { message: '协议类型不正确' })
  kind!: string;

  @IsIn([...AGREEMENT_PLATFORMS], { message: '前端类型不正确' })
  platform!: string;

  @IsString({ message: '标题不正确' })
  @MinLength(1, { message: '标题不正确' })
  @MaxLength(AGREEMENT_TITLE_MAX, { message: '标题不正确' })
  title!: string;

  @IsString({ message: '正文不正确' })
  @MinLength(1, { message: '正文不正确' })
  @MaxLength(AGREEMENT_BODY_MAX, { message: '正文不正确' })
  body!: string;
}
