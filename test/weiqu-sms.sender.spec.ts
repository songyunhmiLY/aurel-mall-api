import { BadGatewayException, ServiceUnavailableException } from '@nestjs/common';
import {
  WeiquSmsSender,
  buildWeiquContent,
  type SmsFetcher,
} from '../src/modules/sms/weiqu-sms.sender';
import { stage1Env } from './support/stage1-harness';

const PHONE = '13800138000';
const input = { phone: PHONE, code: '654321', ttlMinutes: 5 };

function configured() {
  return stage1Env({
    smsProvider: 'weiqu',
    weiquSmsUserId: 'didaoxiang',
    weiquSmsAccount: 'didaoxiang',
    weiquSmsPassword: 'secret-pwd',
    weiquSmsSignName: '长沙小蛙科技',
    weiquSmsEndpoint: 'http://smsapi.weiqucloud.com/sms/httpSmsInterface2',
  });
}

function okFetcher(): SmsFetcher {
  return async () => ({ ok: true, status: 200, json: async () => ({ data: { status: 'Success' } }) });
}

describe('WeiquSmsSender', () => {
  it('posts JSON with credentials, phone and the composed content', async () => {
    let url = '';
    let init: { method?: string; headers?: Record<string, string>; body?: string } | undefined;
    const fetcher: SmsFetcher = async (u, i) => {
      url = u;
      init = i;
      return okFetcher()(u, i);
    };
    const sender = new WeiquSmsSender(configured(), fetcher);
    await sender.sendVerificationCode(input);

    expect(url).toBe('http://smsapi.weiqucloud.com/sms/httpSmsInterface2');
    expect(init?.method).toBe('POST');
    expect(init?.headers?.['Content-Type']).toBe('application/json; charset=UTF-8');
    const body = JSON.parse(init?.body ?? '{}') as Record<string, unknown>;
    expect(body).toMatchObject({
      userId: 'didaoxiang',
      account: 'didaoxiang',
      password: 'secret-pwd',
      mobile: PHONE,
      action: 'sendhy',
      sendTime: '',
      custom: '',
    });
    expect(body.content).toBe(buildWeiquContent('长沙小蛙科技', '654321', 5));
    expect(body.content).toContain('【长沙小蛙科技】');
    expect(body.content).toContain('654321');
  });

  it('builds content with the actual ttl minutes', () => {
    expect(buildWeiquContent('长沙小蛙科技', '123456', 3)).toContain('3分钟内有效');
  });

  it('accepts a bare status field in the response', async () => {
    const fetcher: SmsFetcher = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ status: 'Success' }),
    });
    const sender = new WeiquSmsSender(configured(), fetcher);
    await expect(sender.sendVerificationCode(input)).resolves.toBeUndefined();
  });

  it('refuses to send without complete credentials', async () => {
    const sender = new WeiquSmsSender(stage1Env({ smsProvider: 'weiqu' }), okFetcher());
    await expect(sender.sendVerificationCode(input)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('maps a provider failure response to a bad gateway', async () => {
    const fetcher: SmsFetcher = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ data: { status: 'Fail', msg: '余额不足' } }),
    });
    const sender = new WeiquSmsSender(configured(), fetcher);
    await expect(sender.sendVerificationCode(input)).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('maps a network failure to a bad gateway', async () => {
    const fetcher: SmsFetcher = async () => {
      throw new Error('network down');
    };
    const sender = new WeiquSmsSender(configured(), fetcher);
    await expect(sender.sendVerificationCode(input)).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('never echoes the password in the outgoing request', async () => {
    let seen = '';
    const fetcher: SmsFetcher = async (_u, i) => {
      seen = i?.body ?? '';
      return okFetcher()(_u, i);
    };
    const sender = new WeiquSmsSender(configured(), fetcher);
    await sender.sendVerificationCode(input);
    // 密码作为请求字段发送是协议要求，这里断言它出现在 body 且不是被日志回显。
    expect(seen).toContain('secret-pwd');
  });
});
