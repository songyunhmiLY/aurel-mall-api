import { BadGatewayException, ServiceUnavailableException } from '@nestjs/common';
import { createHmac, randomUUID } from 'node:crypto';
import type { AppEnv } from '../../config/app-env';
import type { SmsClock, SmsSender, SmsVerificationInput } from './sms-sender';

/** 阿里云短信 RPC API（Dysmsapi 2017-05-25）。 */
const ALIYUN_SMS_ENDPOINT = 'https://dysmsapi.aliyuncs.com/';
const ALIYUN_SMS_VERSION = '2017-05-25';
const ALIYUN_SMS_ACTION = 'SendSms';

/** 便于测试注入，不依赖 DOM/undici 的类型定义。 */
export type SmsFetcher = (
  url: string,
  init?: { method?: string; headers?: Record<string, string> },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

interface AliyunSmsResponse {
  Code?: unknown;
  Message?: unknown;
  RequestId?: unknown;
}

/**
 * 阿里云短信发送策略。凭据只从环境变量读取，不落库、不写日志。
 * 腾讯云短信报备完成后新增一个实现同样接口的类即可，业务层零改动。
 */
export class AliyunSmsSender implements SmsSender {
  readonly provider = 'aliyun';

  private readonly fetcher: SmsFetcher;

  constructor(
    private readonly env: AppEnv,
    private readonly clock: SmsClock,
    fetcher?: SmsFetcher,
  ) {
    this.fetcher = fetcher ?? (globalThis.fetch as unknown as SmsFetcher);
  }

  async sendVerificationCode(input: SmsVerificationInput): Promise<void> {
    const accessKeyId = this.env.aliyunSmsAccessKeyId;
    const accessKeySecret = this.env.aliyunSmsAccessKeySecret;
    const signName = this.env.aliyunSmsSignName;
    const templateCode = this.env.aliyunSmsTemplateCode;
    if (!accessKeyId || !accessKeySecret || !signName || !templateCode) {
      throw new ServiceUnavailableException('阿里云短信未配置完整，请联系管理员');
    }

    const timestamp = (await this.clock.realNow()).toISOString().replace(/\.\d{3}Z$/, 'Z');
    const params: Record<string, string> = {
      AccessKeyId: accessKeyId,
      Action: ALIYUN_SMS_ACTION,
      Format: 'JSON',
      PhoneNumbers: input.phone,
      RegionId: this.env.aliyunSmsRegionId,
      SignName: signName,
      SignatureMethod: 'HMAC-SHA1',
      SignatureNonce: randomUUID(),
      SignatureVersion: '1.0',
      TemplateCode: templateCode,
      TemplateParam: JSON.stringify({ code: input.code }),
      Timestamp: timestamp,
      Version: ALIYUN_SMS_VERSION,
    };
    const canonical = canonicalize(params);
    const stringToSign = `GET&${percentEncode('/')}&${percentEncode(canonical)}`;
    const signature = createHmac('sha1', `${accessKeySecret}&`)
      .update(stringToSign)
      .digest('base64');
    const url = `${ALIYUN_SMS_ENDPOINT}?Signature=${percentEncode(signature)}&${canonical}`;

    let response: { ok: boolean; status: number; json(): Promise<unknown> };
    try {
      response = await this.fetcher(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
    } catch {
      throw new BadGatewayException('短信通道暂时不可用，请稍后再试');
    }
    const payload = (await response.json().catch(() => ({}))) as AliyunSmsResponse;
    if (!response.ok || payload.Code !== 'OK') {
      const code = typeof payload.Code === 'string' ? payload.Code : `HTTP_${response.status}`;
      throw new BadGatewayException(`短信发送失败（${code}）`);
    }
  }
}

/** 按参数名排序并做 RFC3986 百分号编码，生成阿里云要求的规范化查询串。 */
function canonicalize(params: Record<string, string>): string {
  return Object.keys(params)
    .sort()
    .map((key) => `${percentEncode(key)}=${percentEncode(params[key] ?? '')}`)
    .join('&');
}

function percentEncode(value: string): string {
  return encodeURIComponent(value)
    .replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/\+/g, '%20');
}
