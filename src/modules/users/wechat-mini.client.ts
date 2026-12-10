import {
  BadGatewayException,
  BadRequestException,
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { AppEnv } from '../../config/app-env';
import { APP_ENV } from '../../config/tokens';

export interface WechatMiniLoginSession {
  openid: string;
  unionid: string | null;
}

/**
 * 只调用微信小程序登录和手机号组件。
 * AppId / AppSecret 来自环境变量，不写进仓库。
 */
@Injectable()
export class WechatMiniClient {
  constructor(@Inject(APP_ENV) private readonly env: AppEnv) {}

  async exchangeLoginCode(code: string): Promise<WechatMiniLoginSession> {
    const { appId, appSecret } = this.credentials();
    const url = new URL('https://api.weixin.qq.com/sns/jscode2session');
    url.searchParams.set('appid', appId);
    url.searchParams.set('secret', appSecret);
    url.searchParams.set('js_code', code);
    url.searchParams.set('grant_type', 'authorization_code');
    const body = await this.request(url, { method: 'GET' });
    assertOk(body, new UnauthorizedException('微信登录失败'));
    const openid = body.openid;
    if (typeof openid !== 'string' || openid.length < 1 || openid.length > 128) {
      throw new UnauthorizedException('微信登录失败');
    }
    return { openid, unionid: readUnionId(body.unionid) };
  }

  async exchangePhoneCode(code: string): Promise<string> {
    const accessToken = await this.fetchAccessToken();
    const url = new URL('https://api.weixin.qq.com/wxa/business/getuserphonenumber');
    url.searchParams.set('access_token', accessToken);
    const body = await this.request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    assertOk(body, new BadRequestException('微信手机号获取失败'));
    const phone = readPhone(body.phone_info);
    if (!phone) {
      throw new BadRequestException('微信手机号获取失败');
    }
    return phone;
  }

  /**
   * 上传发货信息到微信「发货信息管理」（小程序订单中心）。
   * 实物电商发货后必须同步，否则微信会限制小程序支付能力。
   * payload 结构见微信文档 wxa/sec/order/upload_shipping_info。
   */
  async uploadShippingInfo(payload: Record<string, unknown>): Promise<void> {
    const accessToken = await this.fetchAccessToken();
    const url = new URL('https://api.weixin.qq.com/wxa/sec/order/upload_shipping_info');
    url.searchParams.set('access_token', accessToken);
    const body = await this.request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assertOk(body, new BadGatewayException('微信发货信息上传失败'));
  }

  /**
   * 生成带邀请码的小程序码，scene 只放 6 位邀请码，落地页固定登录页。
   * 微信返回二进制图片；失败时返回 JSON 错误体。
   */
  async createInviteQrCode(scene: string): Promise<string> {
    if (!/^\d{6}$/.test(scene)) {
      throw new BadRequestException('邀请码不正确');
    }
    const accessToken = await this.fetchAccessToken();
    const url = new URL('https://api.weixin.qq.com/wxa/getwxacodeunlimit');
    url.searchParams.set('access_token', accessToken);
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          scene,
          page: 'pages/auth/login',
          check_path: false,
          env_version: this.env.wechatQrEnvVersion,
          width: 430,
        }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new BadGatewayException('微信接口不可用');
    }
    const contentType = response.headers.get('content-type') ?? '';
    if (!response.ok || contentType.includes('application/json')) {
      let detail = '';
      try {
        const body = (await response.json()) as Record<string, unknown>;
        detail = typeof body.errmsg === 'string' ? body.errmsg : '';
      } catch {
        detail = '';
      }
      throw new BadGatewayException(`小程序码生成失败${detail ? `：${detail}` : ''}`);
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length < 1) {
      throw new BadGatewayException('小程序码生成失败');
    }
    return buffer.toString('base64');
  }

  private async fetchAccessToken(): Promise<string> {
    const { appId, appSecret } = this.credentials();
    const url = new URL('https://api.weixin.qq.com/cgi-bin/token');
    url.searchParams.set('grant_type', 'client_credential');
    url.searchParams.set('appid', appId);
    url.searchParams.set('secret', appSecret);
    const body = await this.request(url, { method: 'GET' });
    assertOk(body, new BadGatewayException('微信接口不可用'));
    const token = body.access_token;
    if (typeof token !== 'string' || token.length < 1) {
      throw new BadGatewayException('微信接口不可用');
    }
    return token;
  }

  private credentials(): { appId: string; appSecret: string } {
    const appId = this.env.wechatMiniAppId;
    const appSecret = this.env.wechatMiniAppSecret;
    if (!appId || !appSecret) {
      throw new ServiceUnavailableException('小程序未配置');
    }
    return { appId, appSecret };
  }

  private async request(url: URL, init: RequestInit): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
    } catch {
      throw new BadGatewayException('微信接口不可用');
    }
    let parsed: unknown;
    try {
      parsed = (await response.json()) as unknown;
    } catch {
      throw new BadGatewayException('微信接口不可用');
    }
    if (typeof parsed !== 'object' || parsed === null) {
      throw new BadGatewayException('微信接口不可用');
    }
    return parsed as Record<string, unknown>;
  }
}

function assertOk(
  body: Record<string, unknown>,
  failure: UnauthorizedException | BadRequestException | BadGatewayException,
): void {
  const errcode = body.errcode;
  if (typeof errcode === 'number' && errcode !== 0) {
    throw failure;
  }
}

function readUnionId(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > 128) {
    return null;
  }
  return trimmed;
}

/**
 * 微信手机号组件返回的号码，统一成 H5 短信登录用的 11 位大陆号码。
 * 手机号现在是全局唯一登录键，带国家码/分隔符的写法必须先规范化，
 * 否则同一个真实号码会被当成两个账号。
 */
function readPhone(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const pure = record.purePhoneNumber;
  const full = record.phoneNumber;
  const raw =
    typeof pure === 'string' && pure.trim() !== ''
      ? pure.trim()
      : typeof full === 'string'
        ? full.trim()
        : '';
  if (raw.length < 1 || raw.length > 32) {
    return null;
  }
  const normalized = raw.replace(/[\s-]/g, '').replace(/^(?:\+86|0086|86)/, '');
  if (!/^1[3-9]\d{9}$/.test(normalized)) {
    return null;
  }
  return normalized;
}
