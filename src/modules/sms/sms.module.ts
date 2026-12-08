import { Module } from '@nestjs/common';
import { ClockService } from '../../common/clock/clock.service';
import { ClockModule } from '../../common/clock/clock.module';
import { APP_ENV } from '../../config/tokens';
import { SmsCodeService } from './sms-code.service';
import { createSmsSender, SMS_SENDER } from './sms-sender';

/**
 * 短信能力模块。SMS_SENDER 是策略注入点：由 createSmsSender 按 SMS_PROVIDER
 * 选择微趣云（weiqu，当前使用）或阿里云（aliyun，备选）；腾讯云报备完成后
 * 只需新增 TencentSmsSender 并在 createSmsSender 里注册，业务层零改动。
 */
@Module({
  imports: [ClockModule],
  providers: [
    {
      provide: SMS_SENDER,
      inject: [APP_ENV, ClockService],
      useFactory: createSmsSender,
    },
    SmsCodeService,
  ],
  exports: [SmsCodeService, SMS_SENDER],
})
export class SmsModule {}
