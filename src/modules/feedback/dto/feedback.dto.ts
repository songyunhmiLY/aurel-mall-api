import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import {
  FEEDBACK_CONTACT_MAX,
  FEEDBACK_CONTENT_MAX,
  FEEDBACK_HANDLED_BY_MAX,
  FEEDBACK_NOTE_MAX,
} from '../feedback.constants';

export class CreateFeedbackDto {
  @IsString({ message: '请填写反馈内容' })
  @MinLength(1, { message: '请填写反馈内容' })
  @MaxLength(FEEDBACK_CONTENT_MAX, { message: '反馈内容不能超过 2000 字' })
  content!: string;

  @IsOptional()
  @IsString({ message: '联系方式格式不正确' })
  @MaxLength(FEEDBACK_CONTACT_MAX, { message: '联系方式不能超过 128 字' })
  contact?: string;
}

export class HandleFeedbackDto {
  @IsString({ message: '请填写处理工作人员姓名' })
  @MinLength(1, { message: '请填写处理工作人员姓名' })
  @MaxLength(FEEDBACK_HANDLED_BY_MAX, { message: '工作人员姓名不能超过 50 字' })
  handledBy!: string;

  @IsString({ message: '请填写处理备注' })
  @MinLength(1, { message: '请填写处理备注' })
  @MaxLength(FEEDBACK_NOTE_MAX, { message: '处理备注不能超过 500 字' })
  handlingNote!: string;
}
