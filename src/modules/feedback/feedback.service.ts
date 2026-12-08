import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ClockService } from '../../common/clock/clock.service';
import { parsePage, parsePageSize, parseRouteId } from '../../common/http/parse-id';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  FEEDBACK_CONTENT_MAX,
  FEEDBACK_CONTACT_MAX,
  FEEDBACK_HANDLED_BY_MAX,
  FEEDBACK_NOTE_MAX,
  FEEDBACK_STATUSES,
  type FeedbackStatus,
} from './feedback.constants';

export interface FeedbackView {
  id: bigint;
  userId: bigint | null;
  content: string;
  contact: string | null;
  status: FeedbackStatus;
  viewedAt: string | null;
  viewedByAdminId: bigint | null;
  handledAt: string | null;
  handledBy: string | null;
  handlingNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FeedbackList {
  items: FeedbackView[];
  total: number;
  page: number;
  pageSize: number;
  unreadCount: number;
}

interface FeedbackQuery {
  status?: string;
  search?: string;
  page?: string;
  pageSize?: string;
}

@Injectable()
export class FeedbackService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  async submit(content: string, contact: string | undefined, userId?: bigint): Promise<FeedbackView> {
    const normalizedContent = requiredText(content, FEEDBACK_CONTENT_MAX, '请填写反馈内容');
    const normalizedContact = optionalText(contact, FEEDBACK_CONTACT_MAX);
    const now = await this.clock.now();
    const row = await this.prisma.feedback.create({
      data: {
        userId: userId ?? null,
        content: normalizedContent,
        contact: normalizedContact,
        status: 'unread',
        createdAt: now,
        updatedAt: now,
      },
    });
    return toView(row);
  }

  async list(query: FeedbackQuery): Promise<FeedbackList> {
    const page = parsePage(query.page);
    const pageSize = parsePageSize(query.pageSize);
    const status = parseStatus(query.status);
    const search = query.search?.trim() || '';
    const where: {
      status?: string;
      OR?: Array<{ content?: { contains: string } } | { contact?: { contains: string } }>;
    } = {};
    if (status) where.status = status;
    if (search) {
      where.OR = [{ content: { contains: search } }, { contact: { contains: search } }];
    }
    const [total, rows, unreadCount] = await Promise.all([
      this.prisma.feedback.count({ where }),
      this.prisma.feedback.findMany({
        where,
        orderBy: [{ id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.feedback.count({ where: { status: 'unread' } }),
    ]);
    return { items: rows.map(toView), total, page, pageSize, unreadCount };
  }

  /** 查看即将未查看改为处理中；已查看或已处理记录保持原状态。 */
  async detail(rawId: string, adminId: bigint): Promise<FeedbackView> {
    const id = parseRouteId(rawId);
    const now = await this.clock.now();
    await this.prisma.feedback.updateMany({
      where: { id, status: 'unread' },
      data: { status: 'processing', viewedAt: now, viewedByAdminId: adminId, updatedAt: now },
    });
    const row = await this.prisma.feedback.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('反馈不存在');
    return toView(row);
  }

  async remove(rawId: string): Promise<{ deleted: boolean }> {
    const id = parseRouteId(rawId);
    const result = await this.prisma.feedback.deleteMany({ where: { id, status: 'processing' } });
    if (result.count > 0) return { deleted: true };
    const existing = await this.prisma.feedback.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('反馈不存在');
    throw new BadRequestException('仅处理中的反馈可以删除');
  }

  async handle(
    rawId: string,
    handledBy: string,
    handlingNote: string,
    adminId: bigint,
  ): Promise<FeedbackView> {
    const id = parseRouteId(rawId);
    const staffName = requiredText(handledBy, FEEDBACK_HANDLED_BY_MAX, '请填写处理工作人员姓名');
    const note = requiredText(handlingNote, FEEDBACK_NOTE_MAX, '请填写处理备注');
    const now = await this.clock.now();
    const changed = await this.prisma.feedback.updateMany({
      where: { id, status: { not: 'done' } },
      data: {
        status: 'done',
        handledAt: now,
        handledBy: staffName,
        handlingNote: note,
        viewedAt: now,
        viewedByAdminId: adminId,
        updatedAt: now,
      },
    });
    if (changed.count === 0) {
      const existing = await this.prisma.feedback.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('反馈不存在');
      throw new BadRequestException('该反馈已处理完毕，请勿重复提交');
    }
    const row = await this.prisma.feedback.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('反馈不存在');
    return toView(row);
  }
}

function toView(row: {
  id: bigint;
  userId: bigint | null;
  content: string;
  contact: string | null;
  status: string;
  viewedAt: Date | null;
  viewedByAdminId: bigint | null;
  handledAt: Date | null;
  handledBy: string | null;
  handlingNote: string | null;
  createdAt: Date;
  updatedAt: Date;
}): FeedbackView {
  return {
    id: row.id,
    userId: row.userId,
    content: row.content,
    contact: row.contact,
    status: parseStatus(row.status) ?? 'unread',
    viewedAt: row.viewedAt?.toISOString() ?? null,
    viewedByAdminId: row.viewedByAdminId,
    handledAt: row.handledAt?.toISOString() ?? null,
    handledBy: row.handledBy,
    handlingNote: row.handlingNote,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function parseStatus(value: string | undefined): FeedbackStatus | undefined {
  if (!value) return undefined;
  if (!FEEDBACK_STATUSES.includes(value as FeedbackStatus)) {
    throw new BadRequestException('反馈状态不正确');
  }
  return value as FeedbackStatus;
}

function requiredText(value: string, max: number, message: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new BadRequestException(message);
  const text = value.trim();
  if (text.length > max) throw new BadRequestException(`内容不能超过 ${max} 字`);
  return text;
}

function optionalText(value: string | undefined, max: number): string | null {
  if (value == null) return null;
  if (typeof value !== 'string') throw new BadRequestException('联系方式格式不正确');
  const text = value.trim();
  if (!text) return null;
  if (text.length > max) throw new BadRequestException(`联系方式不能超过 ${max} 字`);
  return text;
}
