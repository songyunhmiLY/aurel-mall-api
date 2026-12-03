import { BadRequestException, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { ClockService } from '../../common/clock/clock.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CosClientPort } from './cos.client';
import { StorageSettingsService } from './storage-settings.service';
import { STORAGE_IMAGE_MAX_BYTES, STORAGE_IMAGE_MIMES } from './storage.constants';

export interface ImageUploadResult {
  /** 可直接写进正文/商品字段的完整图片地址。 */
  url: string;
  /** 存储后端：cos 或 database（未配置 COS 时回退）。 */
  provider: 'cos' | 'database';
  /** 对象键或数据库记录 ID。 */
  ref: string;
}

/** 校验上传文件，三处上传入口共用。 */
export function validateImageFile(file: {
  mimetype: string;
  size: number;
  buffer: Buffer;
}): void {
  if (!file || !Buffer.isBuffer(file.buffer)) {
    throw new BadRequestException('请选择图片文件');
  }
  if (!(STORAGE_IMAGE_MIMES as readonly string[]).includes(file.mimetype)) {
    throw new BadRequestException('只支持 png、jpg、gif、webp 图片');
  }
  if (file.size < 1 || file.size > STORAGE_IMAGE_MAX_BYTES) {
    throw new BadRequestException('图片大小要在 5MB 以内');
  }
}

@Injectable()
export class StorageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly settings: StorageSettingsService,
    private readonly cosClient: CosClientPort,
  ) {}

  /** 统一图片上传：配置 COS 时传 COS，否则回退数据库（与旧 CMS 插图一致）。 */
  async uploadImage(file: {
    mimetype: string;
    size: number;
    buffer: Buffer;
  }): Promise<ImageUploadResult> {
    validateImageFile(file);
    const config = await this.settings.readConfig();
    if (!config) {
      return this.uploadToDatabase(file);
    }
    const now = await this.clock.now();
    const key = this.buildObjectKey(config.pathPrefix, now, file.mimetype);
    try {
      await this.cosClient.putObject({
        credentials: {
          secretId: config.secretId,
          secretKey: config.secretKey,
          bucket: config.bucket,
          region: config.region,
        },
        key,
        body: file.buffer,
        contentType: file.mimetype,
      });
    } catch (error) {
      // COS 上传失败时给出明确原因，不静默回退：避免图片散落两处难以排查。
      const detail = error instanceof Error ? error.message : String(error);
      throw new BadRequestException(`对象存储上传失败：${detail}`);
    }
    const base = this.settings.domainBaseOf(config);
    return { url: `${base}${key}`, provider: 'cos', ref: key };
  }

  private async uploadToDatabase(file: {
    mimetype: string;
    size: number;
    buffer: Buffer;
  }): Promise<ImageUploadResult> {
    const now = await this.clock.now();
    const row = await this.prisma.cmsImage.create({
      data: {
        mime: file.mimetype,
        sizeBytes: file.size,
        data: new Uint8Array(file.buffer),
        createdAt: now,
      },
    });
    return {
      url: `/api/v1/uploads/${row.id}`,
      provider: 'database',
      ref: row.id.toString(),
    };
  }

  /** 对象键：{prefix}yyyy/MM/dd/{hex}.{ext}，避免覆盖且便于按日期归档。 */
  private buildObjectKey(prefix: string, now: Date, mimetype: string): string {
    const yyyy = now.getUTCFullYear().toString().padStart(4, '0');
    const mm = (now.getUTCMonth() + 1).toString().padStart(2, '0');
    const dd = now.getUTCDate().toString().padStart(2, '0');
    const hex = randomBytes(16).toString('hex');
    const ext = EXT_BY_MIME[mimetype] ?? 'bin';
    return `${prefix}${yyyy}/${mm}/${dd}/${hex}.${ext}`;
  }
}

const EXT_BY_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
};
