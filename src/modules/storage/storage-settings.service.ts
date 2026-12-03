import { BadRequestException, Injectable } from '@nestjs/common';
import { ClockService } from '../../common/clock/clock.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  COS_BUCKET_KEY,
  COS_CUSTOM_DOMAIN_KEY,
  COS_PATH_PREFIX_KEY,
  COS_REGION_KEY,
  COS_SECRET_ID_KEY,
  COS_SECRET_KEY_KEY,
  COS_SETTING_KEYS,
} from './storage.constants';
import { CosClientPort, CosCredentials } from './cos.client';
import { UpdateStorageSettingsDto } from './dto/update-storage-settings.dto';

export interface StorageSettingsView {
  configured: boolean;
  secretIdMasked: string | null;
  secretKeyMasked: string | null;
  bucket: string | null;
  region: string | null;
  customDomain: string | null;
  pathPrefix: string | null;
  /** 当前对外图片基址（含前缀），未配置时为 null。 */
  publicBaseUrl: string | null;
  updatedAt: string | null;
}

/** 内部使用：完整凭据，禁止写进任何接口响应。 */
export interface StorageConfig extends CosCredentials {
  customDomain: string | null;
  pathPrefix: string;
}

@Injectable()
export class StorageSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly cosClient: CosClientPort,
  ) {}

  async getView(): Promise<StorageSettingsView> {
    const raw = await this.readRaw();
    const configured = Boolean(raw.secretId && raw.secretKey && raw.bucket && raw.region);
    return {
      configured,
      secretIdMasked: mask(raw.secretId),
      secretKeyMasked: mask(raw.secretKey),
      bucket: raw.bucket,
      region: raw.region,
      customDomain: raw.customDomain,
      pathPrefix: raw.pathPrefix,
      publicBaseUrl: configured
        ? this.publicBaseUrlOf({
            secretId: raw.secretId as string,
            secretKey: raw.secretKey as string,
            bucket: raw.bucket as string,
            region: raw.region as string,
            customDomain: raw.customDomain || null,
            pathPrefix: normalizePrefix(raw.pathPrefix),
          })
        : null,
      updatedAt: raw.updatedAt?.toISOString() ?? null,
    };
  }

  async update(
    input: UpdateStorageSettingsDto,
    adminUserId: bigint,
  ): Promise<StorageSettingsView> {
    const fields: Array<[string, string]> = [];
    if (input.secretId !== undefined) fields.push([COS_SECRET_ID_KEY, input.secretId.trim()]);
    if (input.secretKey !== undefined) fields.push([COS_SECRET_KEY_KEY, input.secretKey.trim()]);
    if (input.bucket !== undefined) fields.push([COS_BUCKET_KEY, input.bucket.trim()]);
    if (input.region !== undefined) fields.push([COS_REGION_KEY, input.region.trim()]);
    if (input.customDomain !== undefined) {
      const domain = input.customDomain.trim().replace(/\/+$/, '');
      if (domain && !/^https?:\/\//.test(domain)) {
        throw new BadRequestException('自定义域名必须以 http:// 或 https:// 开头');
      }
      fields.push([COS_CUSTOM_DOMAIN_KEY, domain]);
    }
    if (input.pathPrefix !== undefined) {
      fields.push([COS_PATH_PREFIX_KEY, normalizePrefix(input.pathPrefix)]);
    }
    if (fields.length === 0) {
      throw new BadRequestException('至少提供一项存储配置');
    }
    const now = await this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      for (const [settingKey, settingValue] of fields) {
        const existing = await tx.adminSetting.findUnique({ where: { settingKey } });
        if (existing) {
          await tx.adminSetting.update({
            where: { id: existing.id },
            data: { settingValue, updatedAt: now, updatedByAdminId: adminUserId },
          });
        } else {
          await tx.adminSetting.create({
            data: { settingKey, settingValue, updatedAt: now, updatedByAdminId: adminUserId },
          });
        }
      }
    });
    return this.getView();
  }

  async clear(): Promise<StorageSettingsView> {
    await this.prisma.adminSetting.deleteMany({
      where: { settingKey: { in: [...COS_SETTING_KEYS] } },
    });
    return this.getView();
  }

  /** 测试连接：用当前保存的凭据访问 Bucket 元数据。 */
  async testConnection(): Promise<{ ok: boolean; message: string }> {
    const config = await this.readConfig();
    if (!config) {
      throw new BadRequestException('存储配置不完整，请先填写 SecretId、SecretKey、Bucket 和 Region');
    }
    const credentials: CosCredentials = {
      secretId: config.secretId,
      secretKey: config.secretKey,
      bucket: config.bucket,
      region: config.region,
    };
    try {
      await this.cosClient.headBucket(credentials);
      return { ok: true, message: '连接成功，Bucket 可访问' };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return { ok: false, message: `连接失败：${detail}` };
    }
  }

  /**
   * 连接测试的凭据解析：表单里留空的字段沿用已保存配置。
   * 密钥只显示掩码、平时不回填表单，所以已配置状态下留空是常态。
   */
  async resolveTestCredentials(body: {
    secretId?: string;
    secretKey?: string;
    bucket?: string;
    region?: string;
  }): Promise<{ secretId: string; secretKey: string; bucket: string; region: string }> {
    const raw = await this.readRaw();
    const pick = (input: string | undefined, saved: string | null): string =>
      (input ?? '').trim() || (saved ?? '').trim();
    return {
      secretId: pick(body.secretId, raw.secretId),
      secretKey: pick(body.secretKey, raw.secretKey),
      bucket: pick(body.bucket, raw.bucket),
      region: pick(body.region, raw.region),
    };
  }

  /** 完整配置，供上传服务使用；未配置返回 null。 */
  async readConfig(): Promise<StorageConfig | null> {
    const raw = await this.readRaw();
    if (!raw.secretId || !raw.secretKey || !raw.bucket || !raw.region) {
      return null;
    }
    const config: StorageConfig = {
      secretId: raw.secretId,
      secretKey: raw.secretKey,
      bucket: raw.bucket,
      region: raw.region,
      customDomain: raw.customDomain || null,
      pathPrefix: normalizePrefix(raw.pathPrefix),
    };
    return config;
  }

  /** 域名基址（不含路径前缀），形如 https://img.example.com/ 。 */
  domainBaseOf(config: StorageConfig): string {
    const base = config.customDomain
      ? config.customDomain
      : `https://${config.bucket}.cos.${config.region}.myqcloud.com`;
    return `${base}/`;
  }

  /** 图片访问基址（含路径前缀），形如 https://img.example.com/prod/ 。 */
  publicBaseUrlOf(config: StorageConfig): string {
    return `${this.domainBaseOf(config)}${config.pathPrefix}`;
  }

  private async readRaw(): Promise<RawStorageSettings> {
    const rows = await this.prisma.adminSetting.findMany({
      where: { settingKey: { in: [...COS_SETTING_KEYS] } },
    });
    const values = new Map(rows.map((row) => [row.settingKey, row]));
    let updatedAt: Date | null = null;
    for (const row of rows) {
      if (!updatedAt || row.updatedAt > updatedAt) {
        updatedAt = row.updatedAt;
      }
    }
    return {
      secretId: values.get(COS_SECRET_ID_KEY)?.settingValue || null,
      secretKey: values.get(COS_SECRET_KEY_KEY)?.settingValue || null,
      bucket: values.get(COS_BUCKET_KEY)?.settingValue || null,
      region: values.get(COS_REGION_KEY)?.settingValue || null,
      customDomain: values.get(COS_CUSTOM_DOMAIN_KEY)?.settingValue || null,
      pathPrefix: values.get(COS_PATH_PREFIX_KEY)?.settingValue || null,
      updatedAt,
    };
  }
}

interface RawStorageSettings {
  secretId: string | null;
  secretKey: string | null;
  bucket: string | null;
  region: string | null;
  customDomain: string | null;
  pathPrefix: string | null;
  updatedAt: Date | null;
}

function mask(value: string | null): string | null {
  if (!value) {
    return null;
  }
  if (value.length <= 8) {
    return `${value.slice(0, 2)}****`;
  }
  return `${value.slice(0, 4)}****${value.slice(-4)}`;
}

function normalizePrefix(value: string | null): string {
  if (!value) {
    return '';
  }
  const trimmed = value.trim().replace(/^\/+|\/+$/g, '');
  return trimmed ? `${trimmed}/` : '';
}
