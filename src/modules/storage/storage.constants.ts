/** 对象存储（腾讯云 COS）设置项，存在 admin_settings 表。 */
export const COS_SECRET_ID_KEY = 'storage_cos_secret_id';
export const COS_SECRET_KEY_KEY = 'storage_cos_secret_key';
export const COS_BUCKET_KEY = 'storage_cos_bucket';
export const COS_REGION_KEY = 'storage_cos_region';
export const COS_CUSTOM_DOMAIN_KEY = 'storage_cos_custom_domain';
export const COS_PATH_PREFIX_KEY = 'storage_cos_path_prefix';

export const COS_SETTING_KEYS = [
  COS_SECRET_ID_KEY,
  COS_SECRET_KEY_KEY,
  COS_BUCKET_KEY,
  COS_REGION_KEY,
  COS_CUSTOM_DOMAIN_KEY,
  COS_PATH_PREFIX_KEY,
] as const;

/** 图片上传限制：与 CMS 富文本插图保持一致。 */
export const STORAGE_IMAGE_MIMES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
] as const;
export const STORAGE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
