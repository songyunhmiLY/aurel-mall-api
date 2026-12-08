import { BadGatewayException, ServiceUnavailableException } from '@nestjs/common';
import { AliyunSmsSender, type SmsFetcher } from '../src/modules/sms/aliyun-sms.sender';
import { stage1Env } from './support/stage1-harness';

const PHONE = '13800138000';
const input = { phone: PHONE, code: '654321', ttlMinutes: 5 };
const clock = {
  realNow: async (): Promise<Date> => new Date('2026-11-13T00:00:00.000Z'),
};

function configured() {
  return stage1Env({
    smsProvider: 'aliyun',
    aliyunSmsAccessKeyId: 'test-ak',
    aliyunSmsAccessKeySecret: 'test-sk',
    aliyunSmsSignName: '康链荟',
    aliyunSmsTemplateCode: 'SMS_0001',
    aliyunSmsRegionId: 'cn-hangzhou',
  });
}

function okFetcher(): SmsFetcher {
  return async () => ({ ok: true, status: 200, json: async () => ({ Code: 'OK', RequestId: 'r-1' }) });
}

describe('AliyunSmsSender', () => {
  it('signs the request and sends the code as a template param', async () => {
    const calls: string[] = [];
    const fetcher: SmsFetcher = async (url) => {
      calls.push(url);
      return okFetcher()(url);
    };
    const sender = new AliyunSmsSender(configured(), clock, fetcher);
    await sender.sendVerificationCode(input);

    const raw = calls[0];
    if (!raw) throw new Error('missing request');
    const url = new URL(raw);
    expect(url.origin + url.pathname).toBe('https://dysmsapi.aliyuncs.com/');
    expect(url.searchParams.get('Action')).toBe('SendSms');
    expect(url.searchParams.get('Version')).toBe('2017-05-25');
    expect(url.searchParams.get('PhoneNumbers')).toBe(PHONE);
    expect(url.searchParams.get('SignName')).toBe('康链荟');
    expect(url.searchParams.get('TemplateCode')).toBe('SMS_0001');
    expect(url.searchParams.get('SignatureMethod')).toBe('HMAC-SHA1');
    expect(url.searchParams.get('Timestamp')).toBe('2026-11-13T00:00:00Z');
    expect(url.searchParams.get('Signature')).toBeTruthy();
    expect(JSON.parse(url.searchParams.get('TemplateParam') ?? '{}')).toEqual({ code: '654321' });
    // AccessKeySecret 只用于本地签名，不能出现在请求里。
    expect(raw).not.toContain('test-sk');
  });

  it('refuses to send without complete credentials', async () => {
    const sender = new AliyunSmsSender(stage1Env({ smsProvider: 'aliyun' }), clock, okFetcher());
    await expect(sender.sendVerificationCode(input)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('maps a provider error response to a bad gateway', async () => {
    const fetcher: SmsFetcher = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ Code: 'isv.BUSINESS_LIMIT_CONTROL' }),
    });
    const sender = new AliyunSmsSender(configured(), clock, fetcher);
    await expect(sender.sendVerificationCode(input)).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('maps a network failure to a bad gateway', async () => {
    const fetcher: SmsFetcher = async () => {
      throw new Error('network down');
    };
    const sender = new AliyunSmsSender(configured(), clock, fetcher);
    await expect(sender.sendVerificationCode(input)).rejects.toBeInstanceOf(BadGatewayException);
  });
});
