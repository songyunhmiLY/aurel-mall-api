import { BadRequestException } from '@nestjs/common';
import type { ClockService } from '../src/common/clock/clock.service';
import type { PrismaService } from '../src/common/prisma/prisma.service';
import { CosClientPort, CosPutResult } from '../src/modules/storage/cos.client';
import { StorageService } from '../src/modules/storage/storage.service';
import { StorageSettingsService } from '../src/modules/storage/storage-settings.service';
import { buildStage1 } from './support/stage1-harness';

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

class RecordingCosClient extends CosClientPort {
  readonly puts: Array<{ key: string; body: Buffer; contentType: string }> = [];
  headCalls = 0;
  failPut = false;
  failHead = false;

  async putObject(input: {
    credentials: { secretId: string; secretKey: string; bucket: string; region: string };
    key: string;
    body: Buffer;
    contentType: string;
  }): Promise<CosPutResult> {
    if (this.failPut) {
      throw new Error('模拟上传失败');
    }
    this.puts.push({ key: input.key, body: input.body, contentType: input.contentType });
    return { key: input.key, etag: null };
  }

  async deleteObject(): Promise<void> {
    // 测试用：无需真实删除。
  }

  async headBucket(): Promise<void> {
    this.headCalls += 1;
    if (this.failHead) {
      throw new Error('模拟连接失败');
    }
  }
}

function build() {
  const stage = buildStage1();
  const clock = stage.clock as unknown as ClockService;
  const prisma = stage.db as unknown as PrismaService;
  const cos = new RecordingCosClient();
  const settings = new StorageSettingsService(prisma, clock, cos);
  const storage = new StorageService(prisma, clock, settings, cos);
  return { ...stage, settings, storage, cos, prisma };
}

const FULL_CONFIG = {
  secretId: 'AKIDabcdefghijklmnop',
  secretKey: 'secretKey1234567890',
  bucket: 'shop-1250000000',
  region: 'ap-guangzhou',
  customDomain: 'https://img.example.com/',
  pathPrefix: '/prod//',
};

describe('COS object storage settings and upload', () => {
  it('reports not configured when nothing saved', async () => {
    const { settings } = build();
    const view = await settings.getView();
    expect(view.configured).toBe(false);
    expect(view.publicBaseUrl).toBeNull();
    expect(await settings.readConfig()).toBeNull();
  });

  it('masks secrets and normalizes custom domain / prefix', async () => {
    const { settings } = build();
    const view = await settings.update(FULL_CONFIG, 1n);
    expect(view.configured).toBe(true);
    expect(view.secretIdMasked).toContain('****');
    expect(view.secretIdMasked).not.toContain('abcdefghijklmnop');
    expect(view.secretKeyMasked).toContain('****');
    expect(view.customDomain).toBe('https://img.example.com');
    expect(view.pathPrefix).toBe('prod/');
    expect(view.publicBaseUrl).toBe('https://img.example.com/prod/');
  });

  it('falls back to COS default domain when no custom domain', async () => {
    const { settings } = build();
    await settings.update(
      { ...FULL_CONFIG, customDomain: undefined, pathPrefix: undefined },
      1n,
    );
    const view = await settings.getView();
    expect(view.pathPrefix).toBeNull();
    expect(view.publicBaseUrl).toBe('https://shop-1250000000.cos.ap-guangzhou.myqcloud.com/');
  });

  it('rejects a custom domain without http scheme', async () => {
    const { settings } = build();
    await expect(
      settings.update({ customDomain: 'img.example.com' }, 1n),
    ).rejects.toThrow(BadRequestException);
  });

  it('testConnection reports failure when unconfigured', async () => {
    const { settings, cos } = build();
    await expect(settings.testConnection()).rejects.toThrow(BadRequestException);
    expect(cos.headCalls).toBe(0);
  });

  it('testConnection uses saved credentials and reports failure', async () => {
    const { settings, cos } = build();
    await settings.update(FULL_CONFIG, 1n);
    cos.failHead = true;
    const result = await settings.testConnection();
    expect(result.ok).toBe(false);
    expect(result.message).toContain('连接失败');
    expect(cos.headCalls).toBe(1);
  });

  it('resolveTestCredentials falls back to saved values for blank fields', async () => {
    const { settings, cos } = build();
    await settings.update(FULL_CONFIG, 1n);

    // 密钥留空（页面只显示掩码），Bucket 覆盖为表单新值。
    const credentials = await settings.resolveTestCredentials({ bucket: 'other-1250000000' });
    expect(credentials).toEqual({
      secretId: 'AKIDabcdefghijklmnop',
      secretKey: 'secretKey1234567890',
      bucket: 'other-1250000000',
      region: 'ap-guangzhou',
    });
    expect(await settings.testConnection()).toEqual({ ok: true, message: '连接成功，Bucket 可访问' });
    expect(cos.headCalls).toBe(1);

    // 全新实例（未保存过配置）且表单全空：四个字段都是空串。
    const fresh = build();
    const blank = await fresh.settings.resolveTestCredentials({});
    expect(Object.values(blank).every((value) => value === '')).toBe(true);
  });

  it('uploads to COS with prefix/date key and returns absolute URL', async () => {
    const { settings, storage, cos } = build();
    await settings.update(FULL_CONFIG, 1n);
    const result = await storage.uploadImage({
      mimetype: 'image/png',
      size: PNG.length,
      buffer: PNG,
    });
    expect(result.provider).toBe('cos');
    expect(result.url).toMatch(/^https:\/\/img\.example\.com\/prod\/\d{4}\/\d{2}\/\d{2}\/[0-9a-f]{32}\.png$/);
    expect(cos.puts).toHaveLength(1);
    expect(cos.puts[0]?.contentType).toBe('image/png');
    expect(cos.puts[0]?.body).toBe(PNG);
  });

  it('falls back to database upload when COS unconfigured', async () => {
    const { storage, cos, prisma } = build();
    const result = await storage.uploadImage({
      mimetype: 'image/png',
      size: PNG.length,
      buffer: PNG,
    });
    expect(result.provider).toBe('database');
    expect(result.url).toMatch(/^\/api\/v1\/uploads\/\d+$/);
    expect(cos.puts).toHaveLength(0);
    expect(await prisma.cmsImage.count()).toBe(1);
  });

  it('surfaces COS upload errors instead of silently falling back', async () => {
    const { settings, storage, cos, prisma } = build();
    await settings.update(FULL_CONFIG, 1n);
    cos.failPut = true;
    await expect(
      storage.uploadImage({ mimetype: 'image/png', size: PNG.length, buffer: PNG }),
    ).rejects.toThrow(/对象存储上传失败/);
    expect(await prisma.cmsImage.count()).toBe(0);
  });

  it('rejects invalid images', async () => {
    const { storage } = build();
    await expect(
      storage.uploadImage({ mimetype: 'application/zip', size: 10, buffer: PNG }),
    ).rejects.toThrow(/只支持/);
    await expect(
      storage.uploadImage({ mimetype: 'image/png', size: 6 * 1024 * 1024, buffer: PNG }),
    ).rejects.toThrow(/5MB/);
  });

  it('uploads video assets to COS with an mp4 key and kind=video', async () => {
    const { settings, storage, cos } = build();
    await settings.update(FULL_CONFIG, 1n);
    const video = Buffer.from('00000018667479706d703432', 'hex');
    const result = await storage.uploadAsset({
      mimetype: 'video/mp4',
      size: video.length,
      buffer: video,
    });
    expect(result.kind).toBe('video');
    expect(result.provider).toBe('cos');
    expect(result.url).toMatch(/\.mp4$/);
    expect(cos.puts).toHaveLength(1);
    expect(cos.puts[0]?.contentType).toBe('video/mp4');
  });

  it('requires COS for video and rejects oversized video', async () => {
    const { storage, cos } = build();
    await expect(
      storage.uploadAsset({ mimetype: 'video/mp4', size: 1024, buffer: PNG }),
    ).rejects.toThrow(/对象存储/);
    await expect(
      storage.uploadAsset({
        mimetype: 'video/mp4',
        size: 51 * 1024 * 1024,
        buffer: PNG,
      }),
    ).rejects.toThrow(/50MB/);
    expect(cos.puts).toHaveLength(0);
  });

  it('returns kind=image for image assets without changing the existing policy', async () => {
    const { storage, prisma } = build();
    const result = await storage.uploadAsset({
      mimetype: 'image/png',
      size: PNG.length,
      buffer: PNG,
    });
    expect(result.kind).toBe('image');
    expect(result.provider).toBe('database');
    expect(result.url).toMatch(/^\/api\/v1\/uploads\/\d+$/);
    expect(await prisma.cmsImage.count()).toBe(1);
  });
});
