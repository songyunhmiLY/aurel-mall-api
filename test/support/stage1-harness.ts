import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { MiniProgramTokenService } from '../../src/common/auth/mini-program-token.service';
import type { ClockService } from '../../src/common/clock/clock.service';
import type { PrismaService } from '../../src/common/prisma/prisma.service';
import type { AppEnv } from '../../src/config/app-env';
import type { LockedRuntimeConfig } from '../../src/config/locked-runtime';
import { AdminUsersService } from '../../src/modules/admin/admin-users.service';
import { CatalogService } from '../../src/modules/catalog/catalog.service';
import { SettingsService } from '../../src/modules/settings/settings.service';
import { AddressesService } from '../../src/modules/users/addresses.service';
import { TreesService } from '../../src/modules/rewards/trees/trees.service';
import { KycService } from '../../src/modules/users/kyc.service';
import { UsersService } from '../../src/modules/users/users.service';
import type { WechatMiniClient } from '../../src/modules/users/wechat-mini.client';
import type { SmsCodeService } from '../../src/modules/sms/sms-code.service';
import { Stage1Db } from './stage1-db';

export const UNIT_PRICE_FEN = 100_000;

export class MutableClock {
  current = new Date('2026-11-13T00:00:00.000Z');
  /** 系统真实时间。默认与 current 一致，仿真推进时只改 current。 */
  realCurrent = new Date('2026-11-13T00:00:00.000Z');

  async now(): Promise<Date> {
    return this.current;
  }

  async realNow(): Promise<Date> {
    return this.realCurrent;
  }

  instant(unixMs: number): Date {
    return new Date(unixMs);
  }
}

export class FakeWechat {
  readonly logins = new Map<string, { openid: string; unionid: string | null }>();
  readonly phones = new Map<string, string>();
  calls = 0;

  async exchangeLoginCode(code: string): Promise<{ openid: string; unionid: string | null }> {
    this.calls += 1;
    const found = this.logins.get(code);
    if (!found) {
      throw new UnauthorizedException('微信登录失败');
    }
    return { ...found };
  }

  async exchangePhoneCode(code: string): Promise<string> {
    this.calls += 1;
    const phone = this.phones.get(code);
    if (!phone) {
      throw new BadRequestException('微信手机号获取失败');
    }
    return phone;
  }
}

/** 内存短信验证码替身。固定验证码 123456，记录发送与消费，供 H5 登录/注册单测使用。 */
export class FakeSmsCodes {
  readonly sent: string[] = [];
  readonly consumed: string[] = [];
  failVerify = false;

  async sendCode(phone: string): Promise<{ expiresInSeconds: number }> {
    this.sent.push(phone);
    return { expiresInSeconds: 300 };
  }

  async verifyCode(_phone: string, code: string): Promise<void> {
    if (this.failVerify || code !== '123456') {
      throw new BadRequestException('验证码不正确');
    }
  }

  async consumeCode(phone: string): Promise<void> {
    this.consumed.push(phone);
  }
}

export function stage1Env(overrides: Partial<AppEnv> = {}): AppEnv {
  const env: AppEnv = {
    nodeEnv: 'test',
    port: 3000,
    databaseUrl: 'mysql://u:p@127.0.0.1:3306/db',
    redisUrl: 'redis://127.0.0.1:6379',
    allowClockOverride: false,
    allowPreviewAuth: false,
    simulationEnabled: false,
    orderPaymentTimeoutMinutes: 15,
    adminJwtSecret: 'test-secret-admin',
    miniProgramTokenSecret: 'test-secret-mini',
    corsOrigins: [],
    adminBootstrapUsername: null,
    adminBootstrapPassword: null,
    adminBootstrapDisplayName: null,
    wechatPayNotifyUrl: null,
    wechatMiniAppId: 'wx-test-app',
    wechatMiniAppSecret: 'test-mini-secret',
    wechatQrEnvVersion: 'trial',
    smsProvider: 'none',
    weiquSmsUserId: null,
    weiquSmsAccount: null,
    weiquSmsPassword: null,
    weiquSmsSignName: null,
    weiquSmsEndpoint: 'http://smsapi.weiqucloud.com/sms/httpSmsInterface2',
    aliyunSmsAccessKeyId: null,
    aliyunSmsAccessKeySecret: null,
    aliyunSmsSignName: null,
    aliyunSmsTemplateCode: null,
    aliyunSmsRegionId: 'cn-hangzhou',
    tencentSmsSecretId: null,
    tencentSmsSecretKey: null,
    tencentSmsAppId: null,
    tencentSmsSignName: null,
    tencentSmsTemplateId: null,
    tencentSmsRegion: 'ap-guangzhou',
    marketingManagerMarketThresholdDefault: '2000000',
    locked: lockedConfig(UNIT_PRICE_FEN),
  };
  // 用 assign 而不是展开 overrides：避免 Partial 的可选属性把完整 env 的字段类型放宽成 undefined。
  return Object.assign(env, overrides);
}

export function lockedConfig(startupZoneUnitPriceFen: number): LockedRuntimeConfig {
  return Object.freeze({
    startupZoneUnitPriceFen,
    filingWithdrawalRatioBps: 0,
    filingDailyCheckTime: '00:01',
    startupSalesRatioBps: 0,
    startupPointRatioBps: 0,
    startupPointMidGate: Object.freeze({ minSubOrders: 3, totalUnits: 3, minInvites: 3 }),
    startupPointHighGate: Object.freeze({ minSubOrders: 5, totalUnits: 5, minInvites: 3 }),
    startupAwardSplit: Object.freeze({
      withdrawableBps: 8500,
      pointsBps: 500,
      consumptionBps: 1000,
    }),
    mallSalesRatioBps: 0,
    mallPointRatioBps: 0,
    mallAwardSplit: Object.freeze({
      withdrawableBps: 8500,
      pointsBps: 1000,
      consumptionBps: 500,
    }),
    positionDividendPools: Object.freeze([
      Object.freeze({ positionCode: 'marketing_manager', poolBps: 800 }),
      Object.freeze({ positionCode: 'senior_manager', poolBps: 600 }),
      Object.freeze({ positionCode: 'director', poolBps: 500 }),
      Object.freeze({ positionCode: 'senior_director', poolBps: 400 }),
      Object.freeze({ positionCode: 'chief', poolBps: 300 }),
    ]),
    redPacketDailyAccrualBps: 0,
    redPacketRoundPayThresholdFen: 0,
    redPacketRoundClaimCapFen: 0,
    cofounderDividendRatioBps: 0,
    cofounderStartupDividendRatioBps: 0,
    cofounderMallDividendRatioBps: 0,
    studioStartupSubsidyRatioBps: 0,
    studioMallSubsidyRatioBps: 0,
    opsTeamStartupDividendRatioBps: 0,
    opsTeamMallDividendRatioBps: 0,
  });
}

export function buildStage1(env: AppEnv = stage1Env(), smsCodes = new FakeSmsCodes()) {
  const db = new Stage1Db();
  const clock = new MutableClock();
  const tokens = new MiniProgramTokenService(clock as unknown as ClockService, env);
  const wechat = new FakeWechat();
  const prisma = db as unknown as PrismaService;
  const settings = new SettingsService(prisma, clock as unknown as ClockService, env);
  const users = new UsersService(
    prisma,
    clock as unknown as ClockService,
    tokens,
    wechat as unknown as WechatMiniClient,
    settings,
    smsCodes as unknown as SmsCodeService,
    env,
  );
  const kyc = new KycService(prisma, clock as unknown as ClockService);
  const addresses = new AddressesService(prisma, clock as unknown as ClockService);
  const catalog = new CatalogService(prisma, clock as unknown as ClockService, env.locked);
  const adminUsers = new AdminUsersService(
    prisma,
    clock as unknown as ClockService,
    kyc,
    new TreesService(),
  );
  return { db, clock, env, tokens, wechat, smsCodes, users, kyc, addresses, catalog, adminUsers, settings };
}
