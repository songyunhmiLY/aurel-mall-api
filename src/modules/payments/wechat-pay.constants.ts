export const WECHAT_PAY_CHANNEL = 'wechat';

export const WECHAT_PAY_MCH_ID_KEY = 'wechat_pay_mch_id';
export const WECHAT_PAY_API_CERTIFICATE_KEY = 'wechat_pay_api_certificate';
export const WECHAT_PAY_API_V3_KEY_KEY = 'wechat_pay_api_v3_key';
/** 微信支付公钥（回调验签用），商户平台切换到公钥模式后替代下载的平台证书。 */
export const WECHAT_PAY_PUBLIC_KEY_ID_KEY = 'wechat_pay_public_key_id';
export const WECHAT_PAY_PUBLIC_KEY_KEY = 'wechat_pay_public_key';

export const WECHAT_PAY_SETTING_KEYS = [
  WECHAT_PAY_MCH_ID_KEY,
  WECHAT_PAY_API_CERTIFICATE_KEY,
  WECHAT_PAY_API_V3_KEY_KEY,
  WECHAT_PAY_PUBLIC_KEY_ID_KEY,
  WECHAT_PAY_PUBLIC_KEY_KEY,
] as const;

/** 回调头 Wechatpay-Serial 使用该前缀时，表示微信用支付公钥签名（而非平台证书）。 */
export const WECHAT_PAY_PUBLIC_KEY_ID_PREFIX = 'PUB_KEY_ID_';

export const PAYMENT_PURPOSE_ORDER = 'order';
export const PAYMENT_PURPOSE_COFOUNDER = 'cofounder_activation';

export function activePaymentSlot(orderId: bigint): string {
  return `order:${orderId.toString()}`;
}

export function activeCofounderSlot(userId: bigint): string {
  return `cofounder:${userId.toString()}`;
}
