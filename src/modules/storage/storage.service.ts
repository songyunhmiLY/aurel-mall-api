import { BadRequestException, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { ClockService } from '../../common/clock/clock.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CosClientPort } from './cos.client';
import { StorageSettingsService } from './storage-settings.service';
import {
  STORAGE_IMAGE_MAX_BYTES,
  STORAGE_IMAGE_MIMES,
  STORAGE_VIDEO_MAX_BYTES,
  STORAGE_VIDEO_MIMES,
} from './storage.constants';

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
    // COS 上传失败时给出明确原因，不静默回退：避免图片散落两处难以排查。
    return this.uploadToCos(file, config);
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

  /**
   * 素材库上传：图片或视频。
   * 图片沿用统一策略（配置 COS 走 COS，否则回退数据库）；视频一律要求 COS——
   * 视频体积大，落数据库会拖垮 cms_images，未配置 COS 时明确报错引导先配置。
   * 返回 kind 供上层落素材记录。
   */
  async uploadAsset(file: {
    mimetype: string;
    size: number;
    buffer: Buffer;
  }): Promise<ImageUploadResult & { kind: 'image' | 'video' }> {
    if (!file || !Buffer.isBuffer(file.buffer)) {
      throw new BadRequestException('请选择文件');
    }
    if ((STORAGE_VIDEO_MIMES as readonly string[]).includes(file.mimetype)) {
      if (file.size < 1 || file.size > STORAGE_VIDEO_MAX_BYTES) {
        throw new BadRequestException('视频大小要在 50MB 以内');
      }
      const config = await this.settings.readConfig();
      if (!config) {
        throw new BadRequestException('上传视频前请先在「设置 - 对象存储」配置 COS');
      }
      const result = await this.uploadToCos(file, config);
      return { ...result, kind: 'video' };
    }

    // 非视频走图片校验与既有策略。
    const result = await this.uploadImage(file);
    return { ...result, kind: 'image' };
  }

  /** 上传到 COS 的公共实现，供图片和视频复用。 */
  private async uploadToCos(
    file: { mimetype: string; size: number; buffer: Buffer },
    config: NonNullable<Awaited<ReturnType<StorageSettingsService['readConfig']>>>,
  ): Promise<ImageUploadResult> {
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
      const detail = error instanceof Error ? error.message : String(error);
      throw new BadRequestException(`对象存储上传失败：${detail}`);
    }
    const base = this.settings.domainBaseOf(config);
    return { url: `${base}${key}`, provider: 'cos', ref: key };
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
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-m4v': 'm4v',
};
