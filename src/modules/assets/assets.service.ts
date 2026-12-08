import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ClockService } from '../../common/clock/clock.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { parsePage, parsePageSize, parseRouteId } from '../../common/http/parse-id';
import { normalizeUploadFileName } from '../../common/uploads/file-name';
import { CosClientPort } from '../storage/cos.client';
import { StorageService } from '../storage/storage.service';
import { StorageSettingsService } from '../storage/storage-settings.service';

export interface MediaAssetView {
  id: bigint;
  kind: 'image' | 'video';
  mime: string;
  sizeBytes: bigint;
  url: string;
  provider: 'cos' | 'database';
  ref: string;
  originalName: string;
  uploaderAdminId: bigint;
  createdAt: string;
}

export interface MediaAssetList {
  items: MediaAssetView[];
  total: number;
  page: number;
  pageSize: number;
}

export interface MediaAssetQuery {
  kind?: string;
  search?: string;
  page?: string;
  pageSize?: string;
}

@Injectable()
export class AssetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly storage: StorageService,
    private readonly settings: StorageSettingsService,
    private readonly cosClient: CosClientPort,
  ) {}

  /** 上传素材并落库。文件校验与存储策略委托 StorageService。 */
  async upload(
    file: { mimetype: string; size: number; buffer: Buffer } | undefined,
    originalName: string,
    adminId: bigint,
  ): Promise<MediaAssetView> {
    if (!file || !Buffer.isBuffer(file.buffer)) {
      throw new BadRequestException('请选择文件');
    }
    const uploaded = await this.storage.uploadAsset(file);
    try {
      const row = await this.prisma.mediaAsset.create({
        data: {
          kind: uploaded.kind,
          mime: file.mimetype,
          sizeBytes: BigInt(file.size),
          url: uploaded.url,
          provider: uploaded.provider,
          ref: uploaded.ref,
          originalName: normalizeUploadFileName(originalName || '未命名文件').slice(0, 255),
          uploaderAdminId: adminId,
          createdAt: await this.clock.now(),
        },
      });
      return toView(row);
    } catch (error) {
      // 存储已成功、元数据落库失败时尽力回滚底层文件，避免留下不可管理的孤儿对象。
      if (uploaded.provider === 'cos') {
        try {
          const config = await this.settings.readConfig();
          if (config) {
            await this.cosClient.deleteObject({
              credentials: {
                secretId: config.secretId,
                secretKey: config.secretKey,
                bucket: config.bucket,
                region: config.region,
              },
              key: uploaded.ref,
            });
          }
        } catch {
          // 补偿失败不覆盖原始错误。
        }
      } else {
        const cmsId = parseOptionalBigInt(uploaded.ref);
        if (cmsId !== null) {
          await this.prisma.cmsImage.deleteMany({ where: { id: cmsId } }).catch(() => undefined);
        }
      }
      throw error;
    }
  }

  /** 分页列出素材，可按 kind 筛选、按文件名或地址模糊搜索。 */
  async list(query: MediaAssetQuery): Promise<MediaAssetList> {
    const page = parsePage(query.page);
    const pageSize = parsePageSize(query.pageSize);
    const where: {
      kind?: string;
      OR?: Array<{ originalName?: { contains: string } } | { url?: { contains: string } }>;
    } = {};
    if (query.kind === 'image' || query.kind === 'video') {
      where.kind = query.kind;
    }
    const search = normalizeUploadFileName(query.search?.trim() || '');
    if (search) {
      where.OR = [
        { originalName: { contains: search } },
        { url: { contains: search } },
      ];
      // 兼容修复前已按 latin1 入库的历史文件名，使用中文关键词仍可搜索到。
      if (/[^\x00-\x7F]/.test(search)) {
        const legacyName = Buffer.from(search, 'utf8').toString('latin1');
        if (legacyName !== search) {
          where.OR.push({ originalName: { contains: legacyName } });
        }
      }
    }
    const [total, rows] = await Promise.all([
      this.prisma.mediaAsset.count({ where }),
      this.prisma.mediaAsset.findMany({
        where,
        orderBy: [{ id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { items: rows.map(toView), total, page, pageSize };
  }

  /** 删除素材：先清底层存储（COS 对象或数据库图片），再删记录。 */
  async remove(rawId: string): Promise<void> {
    const id = parseRouteId(rawId);
    const row = await this.prisma.mediaAsset.findUnique({ where: { id } });
    if (!row) {
      throw new NotFoundException('素材不存在');
    }
    if (row.provider === 'cos') {
      const config = await this.settings.readConfig();
      if (config) {
        // 删除失败不阻断记录清理：对象可能已被手工移除，残留对象不影响业务。
        try {
          await this.cosClient.deleteObject({
            credentials: {
              secretId: config.secretId,
              secretKey: config.secretKey,
              bucket: config.bucket,
              region: config.region,
            },
            key: row.ref,
          });
        } catch {
          // 忽略删除对象失败。
        }
      }
    } else if (row.kind === 'image') {
      // 数据库回退只在图片场景出现，ref 即 cms_images.id。
      const cmsId = parseOptionalBigInt(row.ref);
      if (cmsId !== null) {
        await this.prisma.cmsImage.deleteMany({ where: { id: cmsId } });
      }
    }
    await this.prisma.mediaAsset.delete({ where: { id } });
  }
}

function toView(row: {
  id: bigint;
  kind: string;
  mime: string;
  sizeBytes: bigint;
  url: string;
  provider: string;
  ref: string;
  originalName: string;
  uploaderAdminId: bigint;
  createdAt: Date;
}): MediaAssetView {
  return {
    id: row.id,
    kind: row.kind === 'video' ? 'video' : 'image',
    mime: row.mime,
    sizeBytes: row.sizeBytes,
    url: row.url,
    provider: row.provider === 'cos' ? 'cos' : 'database',
    ref: row.ref,
    originalName: normalizeUploadFileName(row.originalName),
    uploaderAdminId: row.uploaderAdminId,
    createdAt: row.createdAt.toISOString(),
  };
}

function parseOptionalBigInt(raw: string): bigint | null {
  if (!/^\d+$/.test(raw)) return null;
  return BigInt(raw);
}
