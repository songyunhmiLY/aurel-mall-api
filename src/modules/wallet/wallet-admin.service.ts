import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ClockService } from '../../common/clock/clock.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { AdminPrincipal } from '../../common/auth/admin-principal';
import {
  ADJUST_CASH_DIRECTIONS,
  ADJUST_CASH_INFLOW,
  ADJUST_CASH_OUTFLOW,
  CASH_WALLET_ADJUST,
  isWalletType,
  LEDGER_ADMIN_ADJUST,
  WALLET_WITHDRAWABLE,
} from './wallet.constants';
import { CashLedgerService } from './cash-ledger.service';
import { WalletService } from './wallet.service';

export interface WalletHoldView {
  id: bigint;
  orderId: bigint;
  walletType: string;
  amountFen: bigint;
  status: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface TransferAdminView {
  id: bigint;
  payerUserId: bigint;
  payerNickname: string;
  payeeUserId: bigint;
  payeeNickname: string;
  amountFen: bigint;
  createdAt: Date;
}

export interface WalletAdjustmentView {
  id: bigint;
  userId: bigint;
  userNickname: string;
  walletType: string;
  direction: string;
  amountFen: bigint;
  remark: string;
  cashDirection: string;
  cashAmountFen: bigint;
  operatorAdminId: bigint;
  operatorName: string;
  createdAt: Date;
}

/**
 * 管理端查看任意会员的三个账户、冻结、流水，以及会员之间的消费账户划转。
 * 另提供后台调账（积分/消费账户可加可扣），联动线下现金收付时写现金流水。
 */
@Injectable()
export class WalletAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly wallet: WalletService,
    private readonly cashLedger: CashLedgerService,
    private readonly clock: ClockService,
  ) {}

  async balances(userId: bigint) {
    await this.requireUser(userId);
    return this.wallet.getBalances(userId);
  }

  async holds(
    userId: bigint,
    status: string | undefined,
    page: number,
    pageSize: number,
  ): Promise<{ items: WalletHoldView[]; total: number; page: number; pageSize: number }> {
    await this.requireUser(userId);
    const where: Prisma.WalletHoldWhereInput = { userId };
    if (status !== undefined && status !== '') {
      where.status = status;
    }
    const [total, rows] = await Promise.all([
      this.prisma.walletHold.count({ where }),
      this.prisma.walletHold.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        orderId: row.orderId,
        walletType: row.walletType,
        amountFen: row.amountFen,
        status: row.status,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      })),
      total,
      page,
      pageSize,
    };
  }

  async ledger(userId: bigint, walletType: string, page: number, pageSize: number) {
    await this.requireUser(userId);
    if (!isWalletType(walletType)) {
      throw new BadRequestException('钱包类型不正确');
    }
    return this.wallet.listLedger(userId, walletType, page, pageSize);
  }

  async transfers(query: {
    payerId?: bigint;
    payeeId?: bigint;
    page: number;
    pageSize: number;
  }): Promise<{ items: TransferAdminView[]; total: number; page: number; pageSize: number }> {
    const where: Prisma.ConsumptionTransferWhereInput = {};
    if (query.payerId !== undefined) {
      where.payerUserId = query.payerId;
    }
    if (query.payeeId !== undefined) {
      where.payeeUserId = query.payeeId;
    }
    const [total, rows] = await Promise.all([
      this.prisma.consumptionTransfer.count({ where }),
      this.prisma.consumptionTransfer.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    const ids = rows.flatMap((row) => [row.payerUserId, row.payeeUserId]);
    const users =
      ids.length === 0 ? [] : await this.prisma.user.findMany({ where: { id: { in: ids } } });
    const nicknames = new Map(users.map((user) => [user.id.toString(), user.nickname]));
    return {
      items: rows.map((row) => ({
        id: row.id,
        payerUserId: row.payerUserId,
        payerNickname: nicknames.get(row.payerUserId.toString()) ?? '会员',
        payeeUserId: row.payeeUserId,
        payeeNickname: nicknames.get(row.payeeUserId.toString()) ?? '会员',
        amountFen: row.amountFen,
        createdAt: row.createdAt,
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  private async requireUser(userId: bigint): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('用户不存在');
    }
  }

  /**
   * 后台调账：给指定用户的积分/消费账户加款或扣款。
   * 钱包流水 bizType=admin_adjust、bizId=调账单号；
   * 联动线下现金收付时另记一条现金流水 bizType=wallet_adjust、bizId=调账单号，
   * 让系统外的现金转账在现金流水里有唯一凭证，总览与对账保持完整。
   */
  async adjust(
    operator: AdminPrincipal,
    userId: bigint,
    input: {
      walletType: string;
      direction: string;
      amountFen: string;
      remark: string;
      cashDirection: string;
      cashAmountFen?: string;
    },
  ): Promise<WalletAdjustmentView> {
    if (!isWalletType(input.walletType)) {
      throw new BadRequestException('钱包类型不正确');
    }
    const walletType = input.walletType;
    if (walletType === WALLET_WITHDRAWABLE) {
      throw new BadRequestException('可提现账户不走调账，请使用提现审核流程');
    }
    if (input.direction !== 'credit' && input.direction !== 'debit') {
      throw new BadRequestException('方向不正确');
    }
    const amountFen = BigInt(input.amountFen);
    if (amountFen <= 0n) {
      throw new BadRequestException('金额必须大于 0');
    }
    const remark = input.remark.trim();
    if (remark.length === 0 || remark.length > 200) {
      throw new BadRequestException('备注需在 1~200 字之间');
    }
    if (!ADJUST_CASH_DIRECTIONS.includes(input.cashDirection as never)) {
      throw new BadRequestException('现金方向不正确');
    }
    const cashDirection = input.cashDirection;
    let cashAmountFen = 0n;
    if (cashDirection === ADJUST_CASH_INFLOW || cashDirection === ADJUST_CASH_OUTFLOW) {
      cashAmountFen = BigInt(input.cashAmountFen ?? input.amountFen);
      if (cashAmountFen <= 0n) {
        throw new BadRequestException('涉及现金时现金金额必须大于 0');
      }
    }
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.status !== 'active') {
      throw new BadRequestException('用户不存在或已停用');
    }
    const now = await this.clock.now();
    const created = await this.prisma.$transaction(async (tx) => {
      await this.wallet.lockAll(tx, userId, now);
      const row = await tx.adminWalletAdjustment.create({
        data: {
          userId,
          walletType,
          direction: input.direction,
          amountFen,
          remark,
          cashDirection,
          cashAmountFen,
          operatorAdminId: operator.id,
          createdAt: now,
        },
      });
      const bizId = row.id.toString();
      if (input.direction === 'credit') {
        await this.wallet.creditInTx(
          tx,
          {
            userId,
            walletType,
            amountFen,
            bizType: LEDGER_ADMIN_ADJUST,
            bizId,
            sourceCode: null,
          },
          now,
        );
      } else {
        await this.wallet.debitAvailable(
          tx,
          userId,
          walletType,
          amountFen,
          LEDGER_ADMIN_ADJUST,
          bizId,
          now,
        );
      }
      if (cashDirection === ADJUST_CASH_INFLOW) {
        await this.cashLedger.recordInflow(tx, {
          amountFen: cashAmountFen,
          bizType: CASH_WALLET_ADJUST,
          bizId,
          occurredAt: now,
        });
      } else if (cashDirection === ADJUST_CASH_OUTFLOW) {
        await this.cashLedger.recordOutflow(tx, {
          amountFen: cashAmountFen,
          bizType: CASH_WALLET_ADJUST,
          bizId,
          occurredAt: now,
        });
      }
      return row;
    });
    return {
      id: created.id,
      userId,
      userNickname: user.nickname,
      walletType: created.walletType,
      direction: created.direction,
      amountFen: created.amountFen,
      remark: created.remark,
      cashDirection: created.cashDirection,
      cashAmountFen: created.cashAmountFen,
      operatorAdminId: operator.id,
      operatorName: operator.displayName,
      createdAt: created.createdAt,
    };
  }

  /** 划转记录列表：后台调账单，按操作时间倒序。 */
  async adjustments(query: {
    userId?: bigint;
    walletType?: string;
    page: number;
    pageSize: number;
  }): Promise<{ items: WalletAdjustmentView[]; total: number; page: number; pageSize: number }> {
    const where: Prisma.AdminWalletAdjustmentWhereInput = {};
    if (query.userId !== undefined) {
      where.userId = query.userId;
    }
    if (query.walletType !== undefined && query.walletType !== '') {
      where.walletType = query.walletType;
    }
    const [total, rows] = await Promise.all([
      this.prisma.adminWalletAdjustment.count({ where }),
      this.prisma.adminWalletAdjustment.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    const userIds = [...new Set(rows.map((row) => row.userId))];
    const adminIds = [...new Set(rows.map((row) => row.operatorAdminId))];
    const [users, admins] = await Promise.all([
      userIds.length === 0
        ? Promise.resolve([])
        : this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, nickname: true } }),
      adminIds.length === 0
        ? Promise.resolve([])
        : this.prisma.adminUser.findMany({
            where: { id: { in: adminIds } },
            select: { id: true, displayName: true, username: true },
          }),
    ]);
    const nicknames = new Map(users.map((row) => [row.id.toString(), row.nickname]));
    const operatorNames = new Map(
      admins.map((row) => [row.id.toString(), row.displayName || row.username]),
    );
    return {
      items: rows.map((row) => ({
        id: row.id,
        userId: row.userId,
        userNickname: nicknames.get(row.userId.toString()) ?? '用户',
        walletType: row.walletType,
        direction: row.direction,
        amountFen: row.amountFen,
        remark: row.remark,
        cashDirection: row.cashDirection,
        cashAmountFen: row.cashAmountFen,
        operatorAdminId: row.operatorAdminId,
        operatorName: operatorNames.get(row.operatorAdminId.toString()) ?? '管理员',
        createdAt: row.createdAt,
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }
}
