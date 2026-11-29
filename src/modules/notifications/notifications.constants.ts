import { NOTIFY_EVENTS, type NotifyEvent } from '../../common/notify/notify-intent';

/** 小程序「我的」页。未配置跳转时使用，避免微信在不传 page 时打开首页。 */
export const DEFAULT_NOTIFY_PAGE = 'pages/mine/index';

/** 腾讯云短信默认地域。管理端留空时发送用这个，密钥本身仍必须由管理端保存。 */
export const DEFAULT_SMS_REGION = 'ap-guangzhou';

export const NOTIFY_PAGE_MAX = 512;

export const DELIVERY_MODES = ['wechat', 'sms', 'both'] as const;
export type DeliveryMode = (typeof DELIVERY_MODES)[number];

export const NOTIFY_MODE_KEY = 'notify_delivery_mode';
export const NOTIFY_SMS_SECRET_ID_KEY = 'notify_sms_secret_id';
export const NOTIFY_SMS_SECRET_KEY_KEY = 'notify_sms_secret_key';
export const NOTIFY_SMS_SDK_APP_ID_KEY = 'notify_sms_sdk_app_id';
export const NOTIFY_SMS_SIGN_NAME_KEY = 'notify_sms_sign_name';
export const NOTIFY_SMS_REGION_KEY = 'notify_sms_region';

/** 这个事件只走短信，不受全局推送方式影响。 */
export const DAILY_REMINDER_EVENT = 'points_daily_reminder';

/** 积分余额每日提醒。时间按上海时间 HH:mm，阈值单位是分。 */
export const NOTIFY_DAILY_TIME_KEY = 'notify_points_daily_time';
export const NOTIFY_DAILY_THRESHOLD_FEN_KEY = 'notify_points_daily_threshold_fen';
/** 当天已处理标记，避免 30 秒一次的定时任务重复发送。 */
export const NOTIFY_DAILY_LAST_DATE_KEY = 'notify_points_daily_last_date';
export const DEFAULT_DAILY_TIME = '09:00';
/** 1000 积分 = 100000 分。 */
export const DEFAULT_DAILY_THRESHOLD_FEN = 100_000;
export const DAILY_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const EVENT_PARTS = ['enabled', 'wx_tpl', 'sms_tpl', 'page', 'slots'] as const;
export type NotifyEventPart = (typeof EVENT_PARTS)[number];

export function isDeliveryMode(value: string): value is DeliveryMode {
  return (DELIVERY_MODES as readonly string[]).includes(value);
}

export function eventSettingKey(event: NotifyEvent, part: NotifyEventPart): string {
  return `notify_evt_${event}_${part}`;
}

export function notifySettingKeys(): string[] {
  const keys = [
    NOTIFY_MODE_KEY,
    NOTIFY_SMS_SECRET_ID_KEY,
    NOTIFY_SMS_SECRET_KEY_KEY,
    NOTIFY_SMS_SDK_APP_ID_KEY,
    NOTIFY_SMS_SIGN_NAME_KEY,
    NOTIFY_SMS_REGION_KEY,
    NOTIFY_DAILY_TIME_KEY,
    NOTIFY_DAILY_THRESHOLD_FEN_KEY,
  ];
  for (const event of NOTIFY_EVENTS) {
    for (const part of EVENT_PARTS) {
      keys.push(eventSettingKey(event, part));
    }
  }
  return keys;
}
