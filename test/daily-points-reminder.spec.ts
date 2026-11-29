import type { ClockService } from '../src/common/clock/clock.service';
import type { NotifyIntent } from '../src/common/notify/notify-intent';
import type { PrismaService } from '../src/common/prisma/prisma.service';
import { DailyPointsReminderService } from '../src/modules/notifications/daily-points-reminder.service';
import type { NotificationDispatchService } from '../src/modules/notifications/notification-dispatch.service';
import type { PrismaNotificationDirectory } from '../src/modules/notifications/notification-directory';
import type {
  NotificationRuntime,
  NotificationSettingsService,
} from '../src/modules/notifications/notification-settings.service';

/** 上海 10:00，晚于默认 09:00。 */
const AT_TEN = new Date('2026-11-29T02:00:00.000Z');
/** 上海 08:30，早于默认 09:00。 */
const AT_EIGHT_THIRTY = new Date('2026-11-29T00:30:00.000Z');

const WALLETS = [
  { userId: 1n, balanceFen: 100_000n },
  { userId: 2n, balanceFen: 99_999n },
  { userId: 3n, balanceFen: 200_000n },
];

function runtime(patch: Partial<NotificationRuntime> = {}): NotificationRuntime {
  const events = {} as NotificationRuntime['events'];
  for (const event of [
    'order_paid',
    'order_shipped',
    'refund_result',
    'lucky_return_credited',
    'withdrawal_outcome',
    'wallet_credit_withdrawable',
    'wallet_credit_points',
    'wallet_credit_consumption',
    'points_daily_reminder',
  ] as const) {
    events[event] = {
      enabled: event === 'points_daily_reminder' ? true : false,
      wechatTemplateId: null,
      smsTemplateId: null,
      pagePath: null,
      slots: [],
    };
  }
  events.points_daily_reminder.smsTemplateId = '123456';
  return {
    deliveryMode: null,
    sms: {
      secretId: 'id',
      secretKey: 'key',
      sdkAppId: '1400000000',
      signName: 'sign',
      region: 'ap-guangzhou',
    },
    events,
    daily: { time: '09:00', thresholdFen: 100_000 },
    ...patch,
  };
}

function makeService(config: NotificationRuntime, now: Date) {
  const rows = new Map<string, { settingKey: string; settingValue: string }>();
  const prisma = {
    adminSetting: {
      findUnique: jest.fn(async ({ where }: { where: { settingKey: string } }) => {
        const row = rows.get(where.settingKey);
        return row ? { ...row, updatedAt: now, updatedByAdminId: null } : null;
      }),
      upsert: jest.fn(
        async ({
          where,
          create,
          update,
        }: {
          where: { settingKey: string };
          create: { settingKey: string; settingValue: string };
          update: Partial<{ settingValue: string }>;
        }) => {
          const row = {
            settingKey: where.settingKey,
            settingValue: update.settingValue ?? create.settingValue,
          };
          rows.set(where.settingKey, row);
          return { ...row, updatedAt: now, updatedByAdminId: null };
        },
      ),
    },
    walletAccount: {
      findMany: jest.fn(
        async ({ where }: { where: { balanceFen: { gte: bigint } } }) =>
          WALLETS.filter((wallet) => wallet.balanceFen >= where.balanceFen.gte),
      ),
    },
  } as unknown as PrismaService;
  const clock = { now: async () => now } as ClockService;
  const settings = { readForSend: async () => config } as NotificationSettingsService;
  const directory = {
    load: jest.fn(async () =>
      new Map([
        ['1', { openid: null, phoneE164: '+8613800138000' }],
        ['2', { openid: null, phoneE164: '+8613800138001' }],
        // 用户 3 达标但没有有效手机号
      ]),
    ),
  } as unknown as PrismaNotificationDirectory;
  const dispatched: NotifyIntent[] = [];
  const dispatch = {
    flush: jest.fn(async (intents: readonly NotifyIntent[]) => {
      dispatched.push(...intents);
    }),
  } as unknown as NotificationDispatchService;
  const service = new DailyPointsReminderService(
    prisma,
    clock,
    settings,
    directory,
    dispatch,
  );
  return { service, dispatched, rows };
}

describe('daily points reminder', () => {
  it('includes the threshold itself, skips users without a valid phone, and sends once that day', async () => {
    const { service, dispatched } = makeService(runtime(), AT_TEN);
    const first = await service.runDue();
    expect(first).toEqual({ bizDate: '2026-11-29', eligible: 1, sent: true });
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]).toMatchObject({
      type: 'points_daily_reminder',
      userId: 1n,
      pointsFen: 100_000n,
    });

    const second = await service.runDue();
    expect(second.sent).toBe(false);
    expect(second.reason).toBe('already_done');
    expect(dispatched).toHaveLength(1);
  });

  it('honors a different threshold', async () => {
    const config = runtime();
    config.daily = { time: '09:00', thresholdFen: 200_000 };
    const { service, dispatched } = makeService(config, AT_TEN);
    // 用户 3 达标但没手机号，用户 1 不够新门槛
    expect(await service.runDue()).toMatchObject({ eligible: 0, sent: false });
    expect(dispatched).toHaveLength(0);
  });

  it('does not send before the configured time', async () => {
    const { service, dispatched } = makeService(runtime(), AT_EIGHT_THIRTY);
    expect(await service.runDue()).toMatchObject({ sent: false, reason: 'too_early' });
    expect(dispatched).toHaveLength(0);
  });

  it('does not send when the event is off or sms is not configured', async () => {
    const off = runtime();
    off.events.points_daily_reminder.enabled = false;
    expect((await makeService(off, AT_TEN).service.runDue()).reason).toBe('disabled');

    const noSms = runtime({ sms: null });
    expect((await makeService(noSms, AT_TEN).service.runDue()).reason).toBe('not_configured');

    const noTemplate = runtime();
    noTemplate.events.points_daily_reminder.smsTemplateId = null;
    expect((await makeService(noTemplate, AT_TEN).service.runDue()).reason).toBe('not_configured');
  });
});
