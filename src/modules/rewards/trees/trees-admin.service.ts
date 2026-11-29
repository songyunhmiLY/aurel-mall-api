import { BadRequestException, ConflictException, Injectable, InternalServerErrorException } from '@nestjs/common';
import type { MarketTreeNode, Prisma } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { ClockService } from '../../../common/clock/clock.service';
import { nextBizMonth, startOfBizMonth } from '../../../common/clock/shanghai-calendar';
import { isUniqueConflict } from '../../../common/prisma/prisma-errors';
import { PRODUCT_ZONE_STARTUP } from '../../catalog/catalog.constants';
import { ORDER_PAID, ORDER_SHIPPED } from '../../orders/order.constants';
import { MARKET_TREE_MAX_PATH_LENGTH, MARKET_TREE_SLOTS } from './market-tree.constants';
import { TreesService } from './trees.service';

type Db = Prisma.TransactionClient | PrismaService;

/** 与 positions.service 中的周期状态保持一致。 */
const PERIOD_OPEN = 'open';
const POSITION_ACTIVE = 'active';

/** 移动与摘除共用同一套落库逻辑，opType 只影响审计记录与前端文案。 */
export type TreeMoveOpType = 'move' | 'remove';

export interface TreeGateView {
  /** 是否存在未发放的职位分红期。 */
  open: boolean;
  performanceMonth: string | null;
  payoutDate: string | null;
  blocked: boolean;
  reason: string | null;
}

export interface TreeMovePreviewView {
  ok: boolean;
  blockers: string[];
  source: TreeNodeView | null;
  target: TreeNodeView | null;
  subtreeSize: number;
  maxNewPathLength: number;
  gate: TreeGateView;
}

export interface TreeSeatPreviewView {
  ok: boolean;
  blockers: string[];
  user: { userId: string; nickname: string; seated: boolean } | null;
  target: TreeNodeView | null;
  gate: TreeGateView;
}

export interface TreeNodeView {
  userId: string;
  nickname: string;
  parentUserId: string | null;
  depth: number;
  childCount: number;
  path: string;
}

interface MovePlan {
  source: MarketTreeNode | null;
  target: MarketTreeNode | null;
  subtree: MarketTreeNode[];
  maxNewPathLength: number;
  blockers: string[];
  gate: TreeGateView;
}

/**
 * 市场树管理操作：整棵子树移动 / 摘除（=移动到指定新上级，不删数据）/ 手动入座。
 *
 * 硬约束（任何操作后都必须成立）：
 * 1. 每个节点的邀请上级仍能从它在市场树里往上找到；
 * 2. 每个节点最多 3 个下级（数据库唯一索引兜底）；
 * 3. 存在未发放的职位分红期时，受影响子树内不得有待结算业绩或职位持有者。
 */
@Injectable()
export class TreesAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly trees: TreesService,
  ) {}

  /** 按数字编号或邀请码找一个用户，附带席位概要，供操作弹窗选择目标。 */
  async lookup(query: string): Promise<Record<string, unknown> | null> {
    const trimmed = query.trim();
    if (trimmed === '') {
      return null;
    }
    let user = null;
    if (/^\d+$/.test(trimmed)) {
      user = await this.prisma.user.findUnique({ where: { id: BigInt(trimmed) } });
    }
    if (!user) {
      user = await this.prisma.user.findUnique({ where: { inviteCode: trimmed } });
    }
    if (!user) {
      return null;
    }
    const node = await this.prisma.marketTreeNode.findUnique({ where: { userId: user.id } });
    const invite = await this.prisma.inviteTreeNode.findUnique({ where: { userId: user.id } });
    return {
      userId: user.id.toString(),
      nickname: user.nickname,
      inviteCode: user.inviteCode,
      seated: node !== null,
      parentUserId: node?.parentUserId ? node.parentUserId.toString() : null,
      childCount: node?.childCount ?? 0,
      depth: node?.depth ?? null,
      inviterUserId: invite?.parentUserId ? invite.parentUserId.toString() : null,
    };
  }

  async previewMove(sourceUserId: bigint, targetUserId: bigint): Promise<TreeMovePreviewView> {
    const plan = await this.buildMovePlan(this.prisma, sourceUserId, targetUserId);
    const sourceView = plan.source ? await toNodeView(this.prisma, plan.source) : null;
    const targetView = plan.target ? await toNodeView(this.prisma, plan.target) : null;
    return {
      ok: plan.blockers.length === 0 && !plan.gate.blocked,
      blockers: plan.blockers,
      source: sourceView,
      target: targetView,
      subtreeSize: plan.subtree.length,
      maxNewPathLength: plan.maxNewPathLength,
      gate: plan.gate,
    };
  }

  async move(
    operatorAdminId: bigint,
    sourceUserId: bigint,
    targetUserId: bigint,
    opType: TreeMoveOpType,
  ): Promise<{ sourceUserId: string; targetUserId: string; movedCount: number; slot: number }> {
    const plan = await this.buildMovePlan(this.prisma, sourceUserId, targetUserId);
    if (plan.blockers.length > 0) {
      throw new BadRequestException(plan.blockers[0]);
    }
    if (plan.gate.blocked) {
      throw new ConflictException(plan.gate.reason ?? '当前存在待发放的职位分红，暂不能操作');
    }
    const now = await this.clock.now();
    return this.prisma.$transaction(async (tx) => {
      const fresh = await this.buildMovePlan(tx, sourceUserId, targetUserId);
      if (fresh.blockers.length > 0) {
        throw new BadRequestException(fresh.blockers[0]);
      }
      if (fresh.gate.blocked) {
        throw new ConflictException(fresh.gate.reason ?? '当前存在待发放的职位分红，暂不能操作');
      }
      const { source, target, subtree } = fresh;
      if (!source || !target) {
        throw new InternalServerErrorException('移动校验状态异常');
      }
      const oldPath = source.path;
      const newPrefix = `${target.path}${sourceUserId.toString()}/`;
      const depthDelta = target.depth + 1 - source.depth;

      const snapshot = {
        opType,
        operatorAdminId: operatorAdminId.toString(),
        sourceUserId: sourceUserId.toString(),
        targetUserId: targetUserId.toString(),
        members: subtree.map((node) => ({
          userId: node.userId.toString(),
          parentUserId: node.parentUserId ? node.parentUserId.toString() : null,
          slot: node.slot,
          depth: node.depth,
          path: node.path,
        })),
      };

      // 给源节点挑一个空槽。唯一索引 (parent_user_id, slot) 兜底并发。
      const siblings = await tx.marketTreeNode.findMany({
        where: { parentUserId: target.userId },
        select: { slot: true },
      });
      const used = new Set(siblings.map((row) => row.slot));
      const free = MARKET_TREE_SLOTS.filter((slot) => !used.has(slot));
      if (free.length === 0) {
        throw new ConflictException('目标市场已满，请先摘除其中一个市场腾出空位');
      }
      let chosenSlot: number | null = null;
      for (const slot of free) {
        try {
          await tx.marketTreeNode.update({
            where: { userId: sourceUserId },
            data: {
              parentUserId: target.userId,
              slot,
              depth: target.depth + 1,
              path: newPrefix,
            },
          });
          chosenSlot = slot;
          break;
        } catch (error) {
          if (!isUniqueConflict(error)) {
            throw error;
          }
        }
      }
      if (chosenSlot === null) {
        throw new ConflictException('目标市场已满，请先摘除其中一个市场腾出空位');
      }

      // 后代整体平移：新路径 = 新前缀 + 旧路径去掉旧前缀的部分。
      for (const node of subtree) {
        if (node.userId === sourceUserId) {
          continue;
        }
        await tx.marketTreeNode.update({
          where: { userId: node.userId },
          data: {
            path: `${newPrefix}${node.path.slice(oldPath.length)}`,
            depth: node.depth + depthDelta,
          },
        });
      }

      // 计数：目标 +1，原上级 -1。
      await tx.marketTreeNode.update({
        where: { userId: target.userId },
        data: { childCount: { increment: 1 } },
      });
      if (source.parentUserId) {
        await tx.marketTreeNode.update({
          where: { userId: source.parentUserId },
          data: { childCount: { decrement: 1 } },
        });
      }

      // 空位索引：受影响的每个上级（子树内未满的 + 目标 + 原上级）全部重建。
      const affectedParents = new Set<string>([target.userId.toString()]);
      if (source.parentUserId) {
        affectedParents.add(source.parentUserId.toString());
      }
      for (const node of subtree) {
        if (node.childCount < MARKET_TREE_SLOTS.length) {
          affectedParents.add(node.userId.toString());
        }
      }
      for (const parentId of affectedParents) {
        await this.trees.refreshOpenSlotsFor(tx, BigInt(parentId));
      }

      // 后置校验：移动后每个人仍能在市场树里往上找到邀请者，不通过就整体回滚。
      await assertInviteInvariantsAfterMove(tx, subtree, sourceUserId, oldPath, newPrefix);

      await tx.marketTreeOperation.create({
        data: {
          opType,
          operatorAdminId,
          sourceUserId,
          targetUserId,
          subtreeSize: subtree.length,
          snapshot: JSON.stringify(snapshot),
          createdAt: now,
        },
      });

      return {
        sourceUserId: sourceUserId.toString(),
        targetUserId: targetUserId.toString(),
        movedCount: subtree.length,
        slot: chosenSlot,
      };
    });
  }

  async previewSeat(userId: bigint, targetUserId: bigint): Promise<TreeSeatPreviewView> {
    const blockers = await this.seatBlockers(this.prisma, userId, targetUserId);
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    const ownSeat = await this.prisma.marketTreeNode.findUnique({ where: { userId } });
    const target = await this.prisma.marketTreeNode.findUnique({
      where: { userId: targetUserId },
    });
    const gate = await this.gateCheck(this.prisma, [userId]);
    const targetView = target ? await toNodeView(this.prisma, target) : null;
    return {
      ok: blockers.length === 0 && !gate.blocked,
      blockers,
      user: user
        ? { userId: user.id.toString(), nickname: user.nickname, seated: ownSeat !== null }
        : null,
      target: targetView,
      gate,
    };
  }

  async seat(
    operatorAdminId: bigint,
    userId: bigint,
    targetUserId: bigint,
  ): Promise<{ userId: string; targetUserId: string; slot: number }> {
    const blockers = await this.seatBlockers(this.prisma, userId, targetUserId);
    if (blockers.length > 0) {
      throw new BadRequestException(blockers[0]);
    }
    const gate = await this.gateCheck(this.prisma, [userId]);
    if (gate.blocked) {
      throw new ConflictException(gate.reason ?? '当前存在待发放的职位分红，暂不能操作');
    }
    const now = await this.clock.now();
    return this.prisma.$transaction(async (tx) => {
      const freshBlockers = await this.seatBlockers(tx, userId, targetUserId);
      if (freshBlockers.length > 0) {
        throw new BadRequestException(freshBlockers[0]);
      }
      const { node: placed, slot: placedSlot } = await this.trees.seatAt(tx, userId, targetUserId, now);
      await tx.marketTreeOperation.create({
        data: {
          opType: 'seat',
          operatorAdminId,
          sourceUserId: userId,
          targetUserId,
          subtreeSize: 1,
          snapshot: JSON.stringify({
            opType: 'seat',
            operatorAdminId: operatorAdminId.toString(),
            userId: userId.toString(),
            parentUserId: targetUserId.toString(),
            slot: placedSlot,
            depth: placed.depth,
            path: placed.path,
          }),
          createdAt: now,
        },
      });
      return {
        userId: userId.toString(),
        targetUserId: targetUserId.toString(),
        slot: placedSlot,
      };
    });
  }

  // ------------------------------------------------------------------
  // 校验
  // ------------------------------------------------------------------

  private async buildMovePlan(
    db: Db,
    sourceUserId: bigint,
    targetUserId: bigint,
  ): Promise<MovePlan> {
    const source = await db.marketTreeNode.findUnique({ where: { userId: sourceUserId } });
    const target = await db.marketTreeNode.findUnique({ where: { userId: targetUserId } });
    const blockers: string[] = [];
    const subtree: MarketTreeNode[] = [];
    let maxNewPathLength = 0;
    let gate: TreeGateView = {
      open: false,
      performanceMonth: null,
      payoutDate: null,
      blocked: false,
      reason: null,
    };

    if (!source) {
      blockers.push('要移动的市场不存在或尚未入座');
    }
    if (!target) {
      blockers.push('目标上级不存在或尚未入座');
    }
    if (!source || !target) {
      return { source, target, subtree, maxNewPathLength, blockers, gate };
    }
    if (source.parentUserId === null) {
      blockers.push('平台根市场不能移动');
    }
    if (target.userId === source.userId) {
      blockers.push('目标上级不能是它自己');
    } else if (target.path.startsWith(source.path)) {
      blockers.push('目标上级在要移动的市场内部，不能移动');
    }
    if (target.childCount >= MARKET_TREE_SLOTS.length) {
      blockers.push('目标市场已满 3 个下级，请先摘除其中一个市场腾出空位');
    }
    if (blockers.length === 0) {
      subtree.push(
        ...(await db.marketTreeNode.findMany({
          where: { path: { startsWith: source.path } },
        })),
      );
      const newPrefix = `${target.path}${sourceUserId.toString()}/`;
      for (const node of subtree) {
        const suffixLength = node.userId === source.userId ? 0 : node.path.length - source.path.length;
        maxNewPathLength = Math.max(maxNewPathLength, newPrefix.length + suffixLength);
      }
      if (maxNewPathLength > MARKET_TREE_MAX_PATH_LENGTH) {
        blockers.push('移动后层级路径过长，无法完成移动');
      } else {
        const message = await findBrokenInviteInvariant(db, source, target, subtree);
        if (message) {
          blockers.push(message);
        }
      }
      gate = await this.gateCheck(db, subtree.map((node) => node.userId));
    }
    return { source, target, subtree, maxNewPathLength, blockers, gate };
  }

  private async seatBlockers(db: Db, userId: bigint, targetUserId: bigint): Promise<string[]> {
    const blockers: string[] = [];
    const user = await db.user.findUnique({ where: { id: userId } });
    if (!user) {
      return ['会员不存在'];
    }
    const existing = await db.marketTreeNode.findUnique({ where: { userId } });
    if (existing) {
      return ['该会员已入座'];
    }
    const invite = await db.inviteTreeNode.findUnique({ where: { userId } });
    if (!invite?.parentUserId) {
      return ['该会员缺少邀请关系，无法入座'];
    }
    const inviter = await db.marketTreeNode.findUnique({
      where: { userId: invite.parentUserId },
    });
    if (!inviter) {
      return ['该会员的邀请者尚未入座，无法入座'];
    }
    const target = await db.marketTreeNode.findUnique({ where: { userId: targetUserId } });
    if (!target) {
      return ['目标上级不存在或尚未入座'];
    }
    if (target.userId !== invite.parentUserId && !target.path.startsWith(inviter.path)) {
      return ['目标上级不在该会员邀请者的市场范围内，不能指定'];
    }
    if (target.childCount >= MARKET_TREE_SLOTS.length) {
      return ['目标市场已满 3 个下级，请先摘除其中一个市场腾出空位'];
    }
    const gate = await this.gateCheck(db, [userId]);
    if (gate.blocked && gate.reason) {
      blockers.push(gate.reason);
    }
    return blockers;
  }

  /**
   * 职位分红闸门：存在未发放的分红期时，受影响子树内不得有该业绩月的创业业绩，
   * 也不得有在职职位持有者（否则人才计数会变）。两项都为零时，操作对本期结果没有影响。
   */
  private async gateCheck(db: Db, userIds: bigint[]): Promise<TreeGateView> {
    const period = await db.positionDividendPeriod.findFirst({ where: { status: PERIOD_OPEN } });
    if (!period) {
      return {
        open: false,
        performanceMonth: null,
        payoutDate: null,
        blocked: false,
        reason: null,
      };
    }
    const view: TreeGateView = {
      open: true,
      performanceMonth: period.performanceMonth,
      payoutDate: period.payoutDate,
      blocked: false,
      reason: null,
    };
    if (userIds.length === 0) {
      return view;
    }
    const month = period.performanceMonth;
    const from = startOfBizMonth(month);
    const until = startOfBizMonth(nextBizMonth(month));
    const startupOrder = await db.order.findFirst({
      where: {
        zone: PRODUCT_ZONE_STARTUP,
        status: { in: [ORDER_PAID, ORDER_SHIPPED] },
        paidAt: { gte: from, lt: until },
        userId: { in: userIds },
      },
      select: { id: true },
    });
    if (startupOrder) {
      return {
        ...view,
        blocked: true,
        reason: `要移动的市场内有 ${month} 月的待发放分红业绩，请等待本期职位分红发放后再操作`,
      };
    }
    const holder = await db.userPosition.findFirst({
      where: { userId: { in: userIds }, status: POSITION_ACTIVE },
      select: { id: true },
    });
    if (holder) {
      return {
        ...view,
        blocked: true,
        reason: '要移动的市场内存在职位持有者，会影响本期分红的人才计数，请等待本期职位分红发放后再操作',
      };
    }
    return view;
  }
}

/**
 * 逐个检查子树成员：移动后邀请上级仍须在其市场树祖先链上。
 * - 源节点 S：移动后祖先 = 目标 T 的祖先链 + T，所以 S 的邀请者必须是 T 或 T 的祖先；
 * - 其余成员：邀请者必须仍在被移动的子树内。
 */
async function findBrokenInviteInvariant(
  db: Db,
  source: MarketTreeNode,
  target: MarketTreeNode,
  subtree: MarketTreeNode[],
): Promise<string | null> {
  for (const node of subtree) {
    const invite = await db.inviteTreeNode.findUnique({ where: { userId: node.userId } });
    if (!invite?.parentUserId) {
      return `会员 ${node.userId} 缺少邀请关系，无法移动`;
    }
    const inviter = await db.marketTreeNode.findUnique({
      where: { userId: invite.parentUserId },
    });
    if (!inviter) {
      return `会员 ${node.userId} 的邀请者尚未入座，无法移动`;
    }
    if (node.userId === source.userId) {
      const ok = inviter.userId === target.userId || target.path.startsWith(inviter.path);
      if (!ok) {
        return `会员 ${node.userId} 的邀请者不在目标上级的祖先链上，移动后邀请关系会断开`;
      }
    } else {
      const ok = inviter.path.startsWith(source.path);
      if (!ok) {
        return `会员 ${node.userId} 的邀请者在要移出的市场之外，移动后邀请关系会断开`;
      }
    }
  }
  return null;
}

/** 落库后的兜底校验：按移动后的路径重新断言，失败抛错让整个事务回滚。 */
async function assertInviteInvariantsAfterMove(
  tx: Prisma.TransactionClient,
  subtree: MarketTreeNode[],
  sourceUserId: bigint,
  sourcePath: string,
  newPrefix: string,
): Promise<void> {
  for (const node of subtree) {
    const newPath =
      node.userId === sourceUserId
        ? newPrefix
        : `${newPrefix}${node.path.slice(sourcePath.length)}`;
    const invite = await tx.inviteTreeNode.findUnique({ where: { userId: node.userId } });
    const inviter = invite?.parentUserId
      ? await tx.marketTreeNode.findUnique({ where: { userId: invite.parentUserId } })
      : null;
    if (!inviter || !newPath.startsWith(inviter.path)) {
      throw new InternalServerErrorException('移动后邀请关系校验未通过，操作已回滚');
    }
  }
}

async function toNodeView(db: Db, node: MarketTreeNode): Promise<TreeNodeView> {
  const user = await db.user.findUnique({ where: { id: node.userId } });
  return {
    userId: node.userId.toString(),
    nickname: user?.nickname ?? '会员',
    parentUserId: node.parentUserId ? node.parentUserId.toString() : null,
    depth: node.depth,
    childCount: node.childCount,
    path: node.path,
  };
}
