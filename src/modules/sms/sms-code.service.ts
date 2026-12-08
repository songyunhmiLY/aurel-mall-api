import {
  BadRequestException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { ClockService } from '../../common/clock/clock.service';
import { RedisService } from '../../common/redis/redis.service';
import type { AppEnv } from '../../config/app-env';
import { APP_ENV } from '../../config/tokens';
import { SMS_SENDER, type SmsSender } from './sms-sender';

/** 验证码 5 分钟有效；60 秒冷却；同一号码每天最多 10 条；最多输错 5 次。 */
export const SMS_CODE_TTL_SECONDS = 5 * 60;
const RESEND_COOLDOWN_SECONDS = 60;
const DAILY_LIMIT = 10;
const MAX_ATTEMPTS = 5;

const KEY_CODE = 'sms:code:';
const KEY_COOLDOWN = 'sms:cooldown:';
const KEY_DAILY = 'sms:daily:';

interface StoredCode {
  hash: string;
  attempts: number;
}

export interface SendSmsCodeResult {
  /** 前端倒计时用；不返回验证码本身。 */
  expiresInSeconds: number;
}

/**
 * 短信验证码：Redis 存哈希（不存明文）、TTL 自动过期、冷却与日限流。
 * 验证成功后不立即删除，未注册用户在同一页面填邀请码时可继续用同一验证码
 * （由短期注册凭证承载「已验证」状态），注册成功后由消费方删除。
 */
@Injectable()
export class SmsCodeService {
  constructor(
    private readonly redis: RedisService,
    private readonly clock: ClockService,
    @Inject(SMS_SENDER) private readonly sender: SmsSender,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  async sendCode(phone: string): Promise<SendSmsCodeResult> {
    const normalized = normalizePhone(phone);
    const cooldownKey = KEY_COOLDOWN + normalized;
    const acquired = await this.redis.client.set(
      cooldownKey,
      '1',
      'EX',
      RESEND_COOLDOWN_SECONDS,
      'NX',
    );
    if (acquired !== 'OK') {
      throw new ServiceUnavailableException('验证码发送过于频繁，请 60 秒后再试');
    }

    const day = shanghaiDate(await this.clock.realNow());
    const dailyKey = `${KEY_DAILY}${day}:${normalized}`;
    const sent = await this.redis.client.incr(dailyKey);
    if (sent === 1) {
      await this.redis.client.expire(dailyKey, 24 * 60 * 60);
    }
    if (sent > DAILY_LIMIT) {
      throw new ServiceUnavailableException('今日验证码发送次数已达上限，请明天再试');
    }

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.redis.client.set(
      KEY_CODE + normalized,
      JSON.stringify({ hash: this.hashCode(normalized, code), attempts: 0 } satisfies StoredCode),
      'EX',
      SMS_CODE_TTL_SECONDS,
    );
    try {
      await this.sender.sendVerificationCode({
        phone: normalized,
        code,
        ttlMinutes: SMS_CODE_TTL_SECONDS / 60,
      });
    } catch (error) {
      // 发送失败不占用验证码、冷却和当日额度，用户可以立即重试。
      await this.redis.client.del(KEY_CODE + normalized, cooldownKey);
      await this.redis.client.decr(dailyKey);
      throw error;
    }
    return { expiresInSeconds: SMS_CODE_TTL_SECONDS };
  }

  /** 校验验证码；成功后保留记录，允许注册阶段继续引用。 */
  async verifyCode(phone: string, code: string): Promise<void> {
    const normalized = normalizePhone(phone);
    const key = KEY_CODE + normalized;
    const raw = await this.redis.client.get(key);
    if (!raw) {
      throw new BadRequestException('验证码已过期，请重新获取');
    }
    let stored: StoredCode;
    try {
      stored = JSON.parse(raw) as StoredCode;
    } catch {
      await this.redis.client.del(key);
      throw new BadRequestException('验证码已失效，请重新获取');
    }
    if (typeof stored.hash !== 'string' || typeof stored.attempts !== 'number') {
      await this.redis.client.del(key);
      throw new BadRequestException('验证码已失效，请重新获取');
    }
    if (stored.attempts >= MAX_ATTEMPTS) {
      await this.redis.client.del(key);
      throw new BadRequestException('验证码错误次数过多，请重新获取');
    }
    const expected = Buffer.from(stored.hash, 'hex');
    const actual = Buffer.from(this.hashCode(normalized, code), 'hex');
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      stored.attempts += 1;
      await this.redis.client.set(key, JSON.stringify(stored), 'EX', SMS_CODE_TTL_SECONDS);
      throw new BadRequestException('验证码不正确');
    }
  }

  /** 注册或登录成功后消费验证码，防止同一码被重复使用。 */
  async consumeCode(phone: string): Promise<void> {
    await this.redis.client.del(KEY_CODE + normalizePhone(phone));
  }

  private hashCode(phone: string, code: string): string {
    return createHash('sha256')
      .update(`${this.env.miniProgramTokenSecret}:${phone}:${code}`)
      .digest('hex');
  }
}

/** 中国大陆手机号；统一格式后再用于查找用户与 Redis key，避免 86/+86 产生两个账户。 */
export function normalizePhone(phone: string): string {
  const trimmed = phone.trim();
  if (!/^1[3-9]\d{9}$/.test(trimmed)) {
    throw new BadRequestException('请填写正确的 11 位手机号');
  }
  return trimmed;
}

/** 上海时间日期，用于按自然日限流。 */
function shanghaiDate(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}
