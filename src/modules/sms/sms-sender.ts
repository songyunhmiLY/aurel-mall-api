import { ServiceUnavailableException } from '@nestjs/common';
import type { AppEnv } from '../../config/app-env';
import { AliyunSmsSender } from './aliyun-sms.sender';

/**
 * 短信发送策略。业务层只依赖这个接口，切换服务商时替换 provider 注册即可，
 * 不需要改验证码、登录或注册代码。
 */
export const SMS_SENDER = Symbol('SMS_SENDER');

/** 短信通道只用系统真实时间（协议时间戳、限流自然日），不受仿真台业务时钟影响。 */
export interface SmsClock {
  realNow(): Promise<Date>;
}

export interface SmsVerificationInput {
  phone: string;
  code: string;
  ttlMinutes: number;
}

export interface SmsSender {
  readonly provider: string;
  sendVerificationCode(input: SmsVerificationInput): Promise<void>;
}

/**
 * 阿里云短信通道已实现；腾讯云短信仍在报备，先在配置层留出参数位，
 * 报备完成后新增一个 TencentSmsSender 并在这里注册即可。
 */
export function createSmsSender(env: AppEnv, clock: SmsClock): SmsSender {
  if (env.smsProvider === 'aliyun') {
    return new AliyunSmsSender(env, clock);
  }
  return {
    provider: env.smsProvider,
    async sendVerificationCode(): Promise<void> {
      if (env.smsProvider === 'tencent') {
        throw new ServiceUnavailableException('腾讯云短信通道待报备完成后启用');
      }
      throw new ServiceUnavailableException('短信通道未配置，请联系管理员');
    },
  };
}
