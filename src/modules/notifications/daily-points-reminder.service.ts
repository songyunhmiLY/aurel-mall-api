import { Injectable, Logger } from '@nestjs/common';
import { ClockService } from '../../common/clock/clock.service';
import { shanghaiAt, shanghaiBizDate } from '../../common/clock/shanghai-calendar';
import type { NotifyIntent } from '../../common/notify/notify-intent';
import { PrismaService } from '../../common/prisma/prisma.service';
import { NotificationDispatchService } from './notification-dispatch.service';
import { PrismaNotificationDirectory } from './notification-directory';
import { NotificationSettingsService } from './notification-settings.service';
import {
  DAILY_REMINDER_EVENT,
  NOTIFY_DAILY_LAST_DATE_KEY,
} from './notifications.constants';

const WALLET_POINTS = 'points';

export interface DailyReminderRunResult {
  bizDate: string;
  /** 达到积分门槛且有有效手机号的用户数。 */
  eligible: number;
  sent: boolean;
  /** 未发送时的原因。 */
  reason?: 'disabled' | 'not_configured' | 'too_early' | 'already_done' | 'no_recipient';
}

/**
 * 积分余额达到门槛的用户每日短信提醒。
 *
 * 只走短信：不读全局推送方式，微信模板和跳转页面对这个事件无效。
 * 短信凭据、模板 ID、模板空位和开关都复用「消息推送」设置；
 * 因为腾讯云短信必须用已审核模板，后台填的是模板 ID 和空位映射，不是正文。
 *
 * 每 30 秒一次的定时任务都会进来，靠「上海业务日 + 当天已处理标记」保证每天最多一次。
 * 标记在发送前写入：并发或发送失败都不会在同一天重复轰炸用户，配置补齐后次日恢复。
 */
@Injectable()
export class DailyPointsReminderService {
  private readonly logger = new Logger(DailyPointsReminderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly settings: NotificationSettingsService,
    private readonly directory: PrismaNotificationDirectory,
    private readonly dispatch: NotificationDispatchService,
  ) {}

  /** 仿真推进按配置时刻打点用。 */
  async configuredTime(): Promise<string> {
    const runtime = await this.settings.readForSend();
    return runtime.daily.time;
  }

  async runDue(): Promise<DailyReminderRunResult> {
    const now = await this.clock.now();
    const bizDate = shanghaiBizDate(now);
    const runtime = await this.settings.readForSend();
    const event = runtime.events[DAILY_REMINDER_EVENT];

    if (!event.enabled) {
      return { bizDate, eligible: 0, sent: false, reason: 'disabled' };
    }
    if (!runtime.sms || !event.smsTemplateId) {
      return { bizDate, eligible: 0, sent: false, reason: 'not_configured' };
    }
    const [hour, minute] = runtime.daily.time.split(':').map(Number);
    if (now < shanghaiAt(bizDate, hour ?? 0, minute ?? 0)) {
      return { bizDate, eligible: 0, sent: false, reason: 'too_early' };
    }
    const last = await this.prisma.adminSetting.findUnique({
      where: { settingKey: NOTIFY_DAILY_LAST_DATE_KEY },
    });
    if (last?.settingValue === bizDate) {
      return { bizDate, eligible: 0, sent: false, reason: 'already_done' };
    }

    const wallets = await this.prisma.walletAccount.findMany({
      where: {
        walletType: WALLET_POINTS,
        balanceFen: { gte: BigInt(runtime.daily.thresholdFen) },
      },
    });
    const recipients = await this.directory.load(wallets.map((wallet) => wallet.userId));
    const intents: NotifyIntent[] = [];
    for (const wallet of wallets) {
      const recipient = recipients.get(wallet.userId.toString());
      if (!recipient?.phoneE164) {
        continue;
      }
      intents.push({
        type: 'points_daily_reminder',
        userId: wallet.userId,
        pointsFen: BigInt(wallet.balanceFen),
        occurredAt: now,
      });
    }
    if (intents.length === 0) {
      return { bizDate, eligible: 0, sent: false, reason: 'no_recipient' };
    }

    const stampAt = now;
    await this.prisma.adminSetting.upsert({
      where: { settingKey: NOTIFY_DAILY_LAST_DATE_KEY },
      create: {
        settingKey: NOTIFY_DAILY_LAST_DATE_KEY,
        settingValue: bizDate,
        updatedAt: stampAt,
        updatedByAdminId: null,
      },
      update: { settingValue: bizDate, updatedAt: stampAt },
    });
    await this.dispatch.flush(intents);
    this.logger.log(`积分余额每日提醒 ${bizDate}: ${intents.length} 人`);
    return { bizDate, eligible: intents.length, sent: true };
  }
}
