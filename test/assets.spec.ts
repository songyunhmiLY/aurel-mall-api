import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { ClockService } from '../src/common/clock/clock.service';
import type { PrismaService } from '../src/common/prisma/prisma.service';
import { AssetsService } from '../src/modules/assets/assets.service';
import type { CosClientPort } from '../src/modules/storage/cos.client';
import type { StorageService } from '../src/modules/storage/storage.service';
import type { StorageSettingsService } from '../src/modules/storage/storage-settings.service';

const NOW = new Date('2026-12-09T04:00:00.000Z');

const ROW = {
  id: 9n,
  kind: 'image',
  mime: 'image/png',
  sizeBytes: 4n,
  url: 'https://img.example.com/prod/2026/12/09/abc.png',
  provider: 'cos',
  ref: 'prod/2026/12/09/abc.png',
  originalName: 'a.png',
  uploaderAdminId: 7n,
  createdAt: NOW,
};

function build() {
  const mediaAsset = {
    create: jest.fn(),
    count: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    delete: jest.fn(),
  };
  const cmsImage = { deleteMany: jest.fn() };
  const prisma = { mediaAsset, cmsImage } as unknown as PrismaService;
  const clock = { now: jest.fn().mockResolvedValue(NOW) } as unknown as ClockService;
  const storage = { uploadAsset: jest.fn() } as unknown as StorageService;
  const settings = { readConfig: jest.fn() } as unknown as StorageSettingsService;
  const cos = { deleteObject: jest.fn() } as unknown as CosClientPort;
  const service = new AssetsService(prisma, clock, storage, settings, cos);
  return { service, prisma, clock, storage, settings, cos, mediaAsset, cmsImage };
}

describe('AssetsService', () => {
  it('uploads through storage, persists metadata and returns the view', async () => {
    const { service, storage, mediaAsset } = build();
    (storage.uploadAsset as jest.Mock).mockResolvedValue({
      url: ROW.url,
      provider: 'cos',
      ref: ROW.ref,
      kind: 'image',
    });
    mediaAsset.create.mockResolvedValue(ROW);

    const result = await service.upload(
      { mimetype: 'image/png', size: 4, buffer: Buffer.from('png!') },
      'a.png',
      7n,
    );

    expect(storage.uploadAsset).toHaveBeenCalledWith({
      mimetype: 'image/png',
      size: 4,
      buffer: Buffer.from('png!'),
    });
    expect(mediaAsset.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        kind: 'image',
        mime: 'image/png',
        sizeBytes: 4n,
        url: ROW.url,
        provider: 'cos',
        ref: ROW.ref,
        originalName: 'a.png',
        uploaderAdminId: 7n,
        createdAt: NOW,
      }),
    });
    expect(result).toEqual({
      ...ROW,
      createdAt: NOW.toISOString(),
    });
  });

  it('normalizes legacy mojibake names before persistence and when listing history', async () => {
    const { service, storage, mediaAsset } = build();
    const legacyName = Buffer.from('春节礼盒.png', 'utf8').toString('latin1');
    (storage.uploadAsset as jest.Mock).mockResolvedValue({
      url: ROW.url,
      provider: 'cos',
      ref: ROW.ref,
      kind: 'image',
    });
    mediaAsset.create.mockResolvedValue({ ...ROW, originalName: '春节礼盒.png' });

    const uploaded = await service.upload(
      { mimetype: 'image/png', size: 4, buffer: Buffer.from('png!') },
      legacyName,
      7n,
    );
    expect(mediaAsset.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ originalName: '春节礼盒.png' }),
    });
    expect(uploaded.originalName).toBe('春节礼盒.png');

    mediaAsset.count.mockResolvedValue(1);
    mediaAsset.findMany.mockResolvedValue([{ ...ROW, originalName: legacyName }]);
    const legacySearch = Buffer.from('春节礼盒', 'utf8').toString('latin1');
    const listed = await service.list({ search: '春节礼盒' });
    expect(listed.items[0]?.originalName).toBe('春节礼盒.png');
    expect(mediaAsset.count).toHaveBeenCalledWith({
      where: {
        OR: [
          { originalName: { contains: '春节礼盒' } },
          { url: { contains: '春节礼盒' } },
          { originalName: { contains: legacySearch } },
        ],
      },
    });
  });

  it('rejects a missing file before calling storage', async () => {
    const { service, storage } = build();
    await expect(service.upload(undefined, '', 7n)).rejects.toThrow(BadRequestException);
    expect(storage.uploadAsset).not.toHaveBeenCalled();
  });

  it('lists assets with kind/search filters and pagination', async () => {
    const { service, mediaAsset } = build();
    mediaAsset.count.mockResolvedValue(1);
    mediaAsset.findMany.mockResolvedValue([ROW]);

    const result = await service.list({
      kind: 'image',
      search: 'a.png',
      page: '2',
      pageSize: '20',
    });

    expect(mediaAsset.count).toHaveBeenCalledWith({
      where: {
        kind: 'image',
        OR: [{ originalName: { contains: 'a.png' } }, { url: { contains: 'a.png' } }],
      },
    });
    expect(mediaAsset.findMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ kind: 'image' }),
      orderBy: [{ id: 'desc' }],
      skip: 20,
      take: 20,
    });
    expect(result).toEqual({
      items: [{ ...ROW, createdAt: NOW.toISOString() }],
      total: 1,
      page: 2,
      pageSize: 20,
    });
  });

  it('deletes the COS object and the asset row', async () => {
    const { service, settings, cos, mediaAsset } = build();
    mediaAsset.findUnique.mockResolvedValue(ROW);
    (settings.readConfig as jest.Mock).mockResolvedValue({
      secretId: 'id',
      secretKey: 'key',
      bucket: 'bucket',
      region: 'region',
      customDomain: null,
      pathPrefix: 'prod/',
    });
    mediaAsset.delete.mockResolvedValue(ROW);

    await service.remove('9');

    expect(cos.deleteObject).toHaveBeenCalledWith({
      credentials: { secretId: 'id', secretKey: 'key', bucket: 'bucket', region: 'region' },
      key: ROW.ref,
    });
    expect(mediaAsset.delete).toHaveBeenCalledWith({ where: { id: 9n } });
  });

  it('deletes database-backed image bytes and the asset row', async () => {
    const { service, mediaAsset, cmsImage } = build();
    mediaAsset.findUnique.mockResolvedValue({
      ...ROW,
      provider: 'database',
      url: '/api/v1/uploads/12',
      ref: '12',
    });
    mediaAsset.delete.mockResolvedValue(ROW);

    await service.remove('9');

    expect(cmsImage.deleteMany).toHaveBeenCalledWith({ where: { id: 12n } });
    expect(mediaAsset.delete).toHaveBeenCalledWith({ where: { id: 9n } });
  });

  it('rejects deleting a missing asset', async () => {
    const { service, mediaAsset } = build();
    mediaAsset.findUnique.mockResolvedValue(null);
    await expect(service.remove('9')).rejects.toThrow(NotFoundException);
    expect(mediaAsset.delete).not.toHaveBeenCalled();
  });
});
