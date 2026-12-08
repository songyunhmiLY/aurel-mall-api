import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { ClockService } from '../src/common/clock/clock.service';
import type { PrismaService } from '../src/common/prisma/prisma.service';
import { FeedbackService } from '../src/modules/feedback/feedback.service';

const NOW = new Date('2026-12-09T06:00:00.000Z');
const ROW = {
  id: 3n,
  userId: null,
  content: '页面打不开',
  contact: '13800000000',
  status: 'unread',
  viewedAt: null,
  viewedByAdminId: null,
  handledAt: null,
  handledBy: null,
  handlingNote: null,
  createdAt: NOW,
  updatedAt: NOW,
};

function build() {
  const feedback = {
    create: jest.fn(),
    count: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    updateMany: jest.fn(),
    deleteMany: jest.fn(),
  };
  const prisma = { feedback } as unknown as PrismaService;
  const clock = { now: jest.fn().mockResolvedValue(NOW) } as unknown as ClockService;
  return { service: new FeedbackService(prisma, clock), feedback };
}

describe('FeedbackService', () => {
  it('creates a guest feedback with unread status', async () => {
    const { service, feedback } = build();
    feedback.create.mockResolvedValue(ROW);
    const result = await service.submit(' 页面打不开 ', ' 13800000000 ');
    expect(feedback.create).toHaveBeenCalledWith({
      data: {
        userId: null,
        content: '页面打不开',
        contact: '13800000000',
        status: 'unread',
        createdAt: NOW,
        updatedAt: NOW,
      },
    });
    expect(result.status).toBe('unread');
  });

  it('records the user id when a logged-in user submits', async () => {
    const { service, feedback } = build();
    feedback.create.mockResolvedValue({ ...ROW, userId: 8n });
    await service.submit('问题', undefined, 8n);
    expect(feedback.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 8n, contact: null }),
    });
  });

  it('rejects empty and oversized content', async () => {
    const { service, feedback } = build();
    await expect(service.submit('   ', undefined)).rejects.toThrow(BadRequestException);
    await expect(service.submit('a'.repeat(2001), undefined)).rejects.toThrow(BadRequestException);
    expect(feedback.create).not.toHaveBeenCalled();
  });

  it('lists filtered feedback and global unread count', async () => {
    const { service, feedback } = build();
    feedback.count.mockResolvedValueOnce(1).mockResolvedValueOnce(4);
    feedback.findMany.mockResolvedValue([ROW]);
    const result = await service.list({ status: 'unread', search: '打不开', page: '2', pageSize: '10' });
    expect(result).toMatchObject({ total: 1, page: 2, pageSize: 10, unreadCount: 4 });
    expect(feedback.findMany).toHaveBeenCalledWith({
      where: {
        status: 'unread',
        OR: [{ content: { contains: '打不开' } }, { contact: { contains: '打不开' } }],
      },
      orderBy: [{ id: 'desc' }],
      skip: 10,
      take: 10,
    });
  });

  it('marks unread feedback as processing only when viewed', async () => {
    const { service, feedback } = build();
    feedback.updateMany.mockResolvedValue({ count: 1 });
    feedback.findUnique.mockResolvedValue({
      ...ROW,
      status: 'processing',
      viewedAt: NOW,
      viewedByAdminId: 7n,
    });
    const result = await service.detail('3', 7n);
    expect(feedback.updateMany).toHaveBeenCalledWith({
      where: { id: 3n, status: 'unread' },
      data: { status: 'processing', viewedAt: NOW, viewedByAdminId: 7n, updatedAt: NOW },
    });
    expect(result.status).toBe('processing');
  });

  it('does not overwrite an already viewed status', async () => {
    const { service, feedback } = build();
    feedback.updateMany.mockResolvedValue({ count: 0 });
    feedback.findUnique.mockResolvedValue({ ...ROW, status: 'done' });
    expect((await service.detail('3', 7n)).status).toBe('done');
  });

  it('deletes processing feedback', async () => {
    const { service, feedback } = build();
    feedback.deleteMany.mockResolvedValue({ count: 1 });
    await expect(service.remove('3')).resolves.toEqual({ deleted: true });
    expect(feedback.deleteMany).toHaveBeenCalledWith({ where: { id: 3n, status: 'processing' } });
  });

  it('rejects deleting unread or done feedback', async () => {
    const { service, feedback } = build();
    feedback.deleteMany.mockResolvedValue({ count: 0 });
    feedback.findUnique.mockResolvedValueOnce(ROW).mockResolvedValueOnce({ ...ROW, status: 'done' });
    await expect(service.remove('3')).rejects.toThrow('仅处理中的反馈可以删除');
    await expect(service.remove('3')).rejects.toThrow('仅处理中的反馈可以删除');
    expect(feedback.deleteMany).toHaveBeenCalledTimes(2);
  });

  it('rejects deleting missing feedback and invalid ids', async () => {
    const { service, feedback } = build();
    feedback.deleteMany.mockResolvedValue({ count: 0 });
    feedback.findUnique.mockResolvedValue(null);
    await expect(service.remove('99')).rejects.toThrow(NotFoundException);
    await expect(service.remove('bad')).rejects.toThrow(BadRequestException);
    expect(feedback.deleteMany).toHaveBeenCalledTimes(1);
  });

  it('requires staff name and note before completing feedback', async () => {
    const { service, feedback } = build();
    await expect(service.handle('3', ' ', '已处理', 7n)).rejects.toThrow(BadRequestException);
    await expect(service.handle('3', '张三', ' ', 7n)).rejects.toThrow(BadRequestException);
    expect(feedback.updateMany).not.toHaveBeenCalled();
  });

  it('completes feedback and stores the handling record', async () => {
    const { service, feedback } = build();
    feedback.updateMany.mockResolvedValue({ count: 1 });
    feedback.findUnique.mockResolvedValue({
      ...ROW,
      status: 'done',
      handledBy: '张三',
      handlingNote: '已联系用户并解决',
      handledAt: NOW,
      viewedByAdminId: 7n,
    });
    const result = await service.handle('3', ' 张三 ', ' 已联系用户并解决 ', 7n);
    expect(feedback.updateMany).toHaveBeenCalledWith({
      where: { id: 3n, status: { not: 'done' } },
      data: expect.objectContaining({
        status: 'done',
        handledBy: '张三',
        handlingNote: '已联系用户并解决',
        handledAt: NOW,
        viewedByAdminId: 7n,
      }),
    });
    expect(result).toMatchObject({ status: 'done', handledBy: '张三', handlingNote: '已联系用户并解决' });
  });

  it('rejects duplicate completion and missing feedback', async () => {
    const { service, feedback } = build();
    feedback.updateMany.mockResolvedValue({ count: 0 });
    feedback.findUnique.mockResolvedValueOnce({ ...ROW, status: 'done' }).mockResolvedValueOnce(null);
    await expect(service.handle('3', '张三', '已处理', 7n)).rejects.toThrow('该反馈已处理完毕');
    await expect(service.handle('99', '张三', '已处理', 7n)).rejects.toThrow(NotFoundException);
  });
});
