import type { ClockService } from '../src/common/clock/clock.service';
import type { RedisService } from '../src/common/redis/redis.service';
import { AliyunSmsSender } from '../src/modules/sms/aliyun-sms.sender';
import {
  SmsCodeService,
  SMS_CODE_TTL_SECONDS,
  normalizePhone,
} from '../src/modules/sms/sms-code.service';
import { createSmsSender, type SmsSender } from '../src/modules/sms/sms-sender';
import { WeiquSmsSender } from '../src/modules/sms/weiqu-sms.sender';
import { stage1Env } from './support/stage1-harness';

const PHONE = '13800138000';

/** 固定真实时间，便于断言限流自然日与协议时间戳。测试文件不受 src 的时间规则约束。 */
const fakeClock = {
  realNow: async (): Promise<Date> => new Date('2026-11-13T00:00:00.000Z'),
};

/** 内存版 ioredis：只实现 SmsCodeService 用到的命令，TTL 随可推进的 now 生效。 */
class FakeRedisClient {
  now = 1_700_000_000_000;
  private store = new Map<string, { value: string; expireAt: number | null }>();

  advance(ms: number): void {
    this.now += ms;
  }

  private live(key: string): { value: string; expireAt: number | null } | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expireAt !== null && entry.expireAt <= this.now) {
      this.store.delete(key);
      return undefined;
    }
    return entry;
  }

  async set(key: string, value: string, ...args: unknown[]): Promise<'OK' | null> {
    let ttl: number | null = null;
    let nx = false;
    for (let i = 0; i < args.length; i += 1) {
      if (args[i] === 'EX') {
        ttl = Number(args[i + 1]);
        i += 1;
      } else if (args[i] === 'NX') {
        nx = true;
      }
    }
    if (nx && this.live(key)) return null;
    this.store.set(key, {
      value,
      expireAt: ttl === null ? null : this.now + ttl * 1000,
    });
    return 'OK';
  }

  async get(key: string): Promise<string | null> {
    return this.live(key)?.value ?? null;
  }

  async del(...keys: string[]): Promise<number> {
    let count = 0;
    for (const key of keys) {
      if (this.store.delete(key)) count += 1;
    }
    return count;
  }

  async incr(key: string): Promise<number> {
    const current = this.live(key);
    const next = Number(current?.value ?? '0') + 1;
    this.store.set(key, { value: String(next), expireAt: current?.expireAt ?? null });
    return next;
  }

  async decr(key: string): Promise<number> {
    const current = this.live(key);
    const next = Number(current?.value ?? '0') - 1;
    this.store.set(key, { value: String(next), expireAt: current?.expireAt ?? null });
    return next;
  }

  async expire(key: string, seconds: number): Promise<number> {
    const entry = this.live(key);
    if (!entry) return 0;
    this.store.set(key, { ...entry, expireAt: this.now + seconds * 1000 });
    return 1;
  }
}

function recordingSender(fail = false): { sender: SmsSender; codes: string[] } {
  const codes: string[] = [];
  const sender: SmsSender = {
    provider: 'fake',
    async sendVerificationCode(input) {
      if (fail) throw new Error('down');
      codes.push(input.code);
    },
  };
  return { sender, codes };
}

function build(sender: SmsSender) {
  const client = new FakeRedisClient();
  const redis = { client } as unknown as RedisService;
  const service = new SmsCodeService(
    redis,
    fakeClock as unknown as ClockService,
    sender,
    stage1Env(),
  );
  return { client, service, clock: fakeClock };
}

describe('SmsCodeService', () => {
  it('stores only a hash of the code and returns the countdown', async () => {
    const { sender, codes } = recordingSender();
    const { client, service } = build(sender);
    const result = await service.sendCode(PHONE);
    expect(result.expiresInSeconds).toBe(SMS_CODE_TTL_SECONDS);
    expect(codes).toHaveLength(1);
    expect(codes[0]).toMatch(/^\d{6}$/);
    const raw = await client.get(`sms:code:${PHONE}`);
    expect(raw).toBeTruthy();
    expect(raw).not.toContain(codes[0]);
  });

  it('enforces the resend cooldown', async () => {
    const { sender } = recordingSender();
    const { client, service } = build(sender);
    await service.sendCode(PHONE);
    await expect(service.sendCode(PHONE)).rejects.toThrow('验证码发送过于频繁');
    client.advance(61_000);
    await expect(service.sendCode(PHONE)).resolves.toEqual({
      expiresInSeconds: SMS_CODE_TTL_SECONDS,
    });
  });

  it('caps the number of codes sent per phone per day', async () => {
    const { sender } = recordingSender();
    const { client, service } = build(sender);
    for (let i = 0; i < 10; i += 1) {
      await service.sendCode(PHONE);
      client.advance(61_000);
    }
    await expect(service.sendCode(PHONE)).rejects.toThrow('今日验证码发送次数已达上限');
  });

  it('locks the code after too many wrong attempts', async () => {
    const { sender, codes } = recordingSender();
    const { service } = build(sender);
    await service.sendCode(PHONE);
    const code = codes[0] ?? '';
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i += 1) {
      await expect(service.verifyCode(PHONE, wrong)).rejects.toThrow('验证码不正确');
    }
    await expect(service.verifyCode(PHONE, code)).rejects.toThrow('验证码错误次数过多');
  });

  it('keeps the code valid after verification until it is consumed', async () => {
    const { sender, codes } = recordingSender();
    const { service } = build(sender);
    await service.sendCode(PHONE);
    const code = codes[0] ?? '';
    await service.verifyCode(PHONE, code);
    await service.verifyCode(PHONE, code); // 同页注册阶段还能引用
    await service.consumeCode(PHONE);
    await expect(service.verifyCode(PHONE, code)).rejects.toThrow('验证码已过期');
  });

  it('rolls back cooldown and daily quota when the provider fails', async () => {
    const failing = recordingSender(true);
    const { client, service, clock } = build(failing.sender);
    await expect(service.sendCode(PHONE)).rejects.toThrow('down');
    // 不推进时间也能立即重试：冷却已被清除。
    const okSender = recordingSender();
    const retry = new SmsCodeService(
      { client } as unknown as RedisService,
      clock as unknown as ClockService,
      okSender.sender,
      stage1Env(),
    );
    await expect(retry.sendCode(PHONE)).resolves.toEqual({ expiresInSeconds: SMS_CODE_TTL_SECONDS });
    expect(okSender.codes).toHaveLength(1);
  });

  it('normalizes only mainland mobile numbers', () => {
    expect(normalizePhone(` ${PHONE} `)).toBe(PHONE);
    expect(() => normalizePhone('+8613800138000')).toThrow('请填写正确的 11 位手机号');
    expect(() => normalizePhone('12345')).toThrow('请填写正确的 11 位手机号');
  });
});

describe('SMS sender strategy', () => {
  const input = { phone: PHONE, code: '123456', ttlMinutes: 5 };

  it('is disabled by default without blocking service startup', async () => {
    const sender = createSmsSender(stage1Env(), fakeClock);
    await expect(sender.sendVerificationCode(input)).rejects.toThrow('短信通道未配置');
  });

  it('reserves tencent until its filing is approved', async () => {
    const sender = createSmsSender(stage1Env({ smsProvider: 'tencent' }), fakeClock);
    await expect(sender.sendVerificationCode(input)).rejects.toThrow('腾讯云短信通道待报备完成后启用');
  });

  it('builds the weiqu implementation when configured', () => {
    expect(createSmsSender(stage1Env({ smsProvider: 'weiqu' }), fakeClock)).toBeInstanceOf(
      WeiquSmsSender,
    );
  });

  it('builds the aliyun implementation when configured', () => {
    expect(createSmsSender(stage1Env({ smsProvider: 'aliyun' }), fakeClock)).toBeInstanceOf(
      AliyunSmsSender,
    );
  });
});
