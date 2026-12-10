import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  FAQ_ANSWER_MAX,
  FAQ_QUESTION_MAX,
  SORT_MAX,
  SORT_MIN,
} from '../cms.constants';

export class CreateFaqDto {
  @IsString({ message: '问题不正确' })
  @MinLength(1, { message: '问题不正确' })
  @MaxLength(FAQ_QUESTION_MAX, { message: '问题不正确' })
  question!: string;

  @IsString({ message: '答案不正确' })
  @MinLength(1, { message: '答案不正确' })
  @MaxLength(FAQ_ANSWER_MAX, { message: '答案不正确' })
  answer!: string;

  @IsOptional()
  @IsInt({ message: '排序不正确' })
  @Min(SORT_MIN, { message: '排序不正确' })
  @Max(SORT_MAX, { message: '排序不正确' })
  sortOrder?: number;

  @IsOptional()
  @IsBoolean({ message: '显示状态不正确' })
  visible?: boolean;
}

export class UpdateFaqDto {
  @IsOptional()
  @IsString({ message: '问题不正确' })
  @MinLength(1, { message: '问题不正确' })
  @MaxLength(FAQ_QUESTION_MAX, { message: '问题不正确' })
  question?: string;

  @IsOptional()
  @IsString({ message: '答案不正确' })
  @MinLength(1, { message: '答案不正确' })
  @MaxLength(FAQ_ANSWER_MAX, { message: '答案不正确' })
  answer?: string;

  @IsOptional()
  @IsInt({ message: '排序不正确' })
  @Min(SORT_MIN, { message: '排序不正确' })
  @Max(SORT_MAX, { message: '排序不正确' })
  sortOrder?: number;
}

export class FaqVisibleDto {
  @IsBoolean({ message: '显示状态不正确' })
  visible!: boolean;
}
