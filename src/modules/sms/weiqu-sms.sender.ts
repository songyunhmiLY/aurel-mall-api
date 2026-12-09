import { BadGatewayException, Logger, ServiceUnavailableException } from '@nestjs/common';
import type { AppEnv } from '../../config/app-env';
import type { SmsSender, SmsVerificationInput } from './sms-sender';

/**
 * 微趣云短信（smsapi.weiqucloud.com，HTTP JSON 接口）。
 *
 * 与阿里云的模板制不同：微趣云把签名与验证码直接拼进 content 正文，
 * 账号/密码/签名只从环境变量读取，不落库、不写日志、不回显。
 * 协议：POST JSON → { data: { status: 'Success' } } 表示成功。
 */

/** 便于测试注入，不依赖 DOM/undici 的类型定义。 */
export type SmsFetcher = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

interface WeiquSmsResponse {
  data?: {
    status?: unknown;
    message?: unknown;
    msg?: unknown;
    taskID?: unknown;
    successCounts?: unknown;
  };
  status?: unknown;
  message?: unknown;
  msg?: unknown;
}

/** 日志里只留号码前后各 3 位，避免把完整手机号写进服务器日志。 */
function maskPhoneForLog(phone: string): string {
  return /^1[3-9]\d{9}$/.test(phone) ? `${phone.slice(0, 3)}****${phone.slice(-4)}` : 'invalid';
}

/** 短信正文，与历史实现保持一致；有效期由实际 TTL 推导，避免出现文案与逻辑不符。 */
export function buildWeiquContent(signName: string, code: string, ttlMinutes: number): string {
  return `【${signName}】您的短信验证码：${code}。${ttlMinutes}分钟内有效。切勿转发或告知他人，以防账号被盗用。若非您本人操作，请忽略本短信。`;
}

export class WeiquSmsSender implements SmsSender {
  readonly provider = 'weiqu';

  private readonly logger = new Logger(WeiquSmsSender.name);
  private readonly fetcher: SmsFetcher;

  constructor(
    private readonly env: AppEnv,
    fetcher?: SmsFetcher,
  ) {
    this.fetcher = fetcher ?? (globalThis.fetch as unknown as SmsFetcher);
  }

  async sendVerificationCode(input: SmsVerificationInput): Promise<void> {
    const { weiquSmsUserId, weiquSmsAccount, weiquSmsPassword, weiquSmsSignName, weiquSmsEndpoint } =
      this.env;
    if (!weiquSmsUserId || !weiquSmsAccount || !weiquSmsPassword || !weiquSmsSignName) {
      throw new ServiceUnavailableException('微趣云短信未配置完整，请联系管理员');
    }

    const body = {
      userId: weiquSmsUserId,
      account: weiquSmsAccount,
      password: weiquSmsPassword,
      mobile: input.phone,
      content: buildWeiquContent(weiquSmsSignName, input.code, input.ttlMinutes),
      sendTime: '',
      action: 'sendhy',
      custom: '',
    };

    let response: { ok: boolean; status: number; json(): Promise<unknown> };
    try {
      response = await this.fetcher(weiquSmsEndpoint, {
        method: 'POST',
        // 显式声明 UTF-8：微趣云按 UTF-8 解析 JSON 正文，缺省时中文签名/正文会乱码。
        headers: { 'Content-Type': 'application/json; charset=UTF-8' },
        body: JSON.stringify(body),
      });
    } catch {
      throw new BadGatewayException('短信通道暂时不可用，请稍后再试');
    }

    const payload = (await response.json().catch(() => ({}))) as WeiquSmsResponse;
    const status = payload.data?.status ?? payload.status;
    const detail = payload.data?.message ?? payload.data?.msg ?? payload.message ?? payload.msg;
    const taskId = payload.data?.taskID;
    const counts = payload.data?.successCounts;
    const masked = maskPhoneForLog(input.phone);
    if (!response.ok || status !== 'Success') {
      // 只记录号码打码后的结果与平台回执文案，不落凭据与验证码。
      this.logger.warn(
        `sms submit failed phone=${masked} http=${response.status} status=${String(status)} detail=${String(detail ?? '')}`,
      );
      const suffix = typeof detail === 'string' && detail ? `（${detail}）` : '';
      throw new BadGatewayException(`短信发送失败${suffix}，请稍后再试`);
    }
    this.logger.log(
      `sms submitted phone=${masked} task=${String(taskId ?? '-')} successCounts=${String(counts ?? '-')}`,
    );
  }
}
