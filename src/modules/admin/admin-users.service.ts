import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, User } from '@prisma/client';
import { USER_STATUS_ACTIVE, USER_STATUS_DISABLED } from '../../common/auth/user-status';
import { hashPassword } from '../../common/auth/password-hasher';
import { isForeignKeyViolation, isUniqueConflict } from '../../common/prisma/prisma-errors';
import { ClockService } from '../../common/clock/clock.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { MARKET_TREE_SLOTS } from '../rewards/trees/market-tree.constants';
import { TreesService } from '../rewards/trees/trees.service';
import { PRODUCT_ZONE_MALL, PRODUCT_ZONE_STARTUP } from '../catalog/catalog.constants';
import { COFOUNDER_STATUS_ACTIVE } from '../cofounder/cofounder.constants';
import { OPS_TEAM_STATUS_ACTIVE } from '../ops-team/ops-team.constants';
import { ORDER_PAID, ORDER_SHIPPED } from '../orders/order.constants';
import { STUDIO_STATUS_ACTIVE } from '../studio/studio.constants';
import { WITHDRAWAL_PAID } from '../wallet/wallet.constants';
import { KYC_STATUS_VERIFIED } from '../users/kyc.constants';
import { KycService, type KycView } from '../users/kyc.service';

/** 订单已支付且未关闭的状态集合。closed 含退款关闭，不计入统计。 */
const PAID_ORDER_STATUSES = [ORDER_PAID, ORDER_SHIPPED];

const WALLET_WITHDRAWABLE = 'withdrawable';
const WALLET_POINTS = 'points';
const WALLET_CONSUMPTION = 'consumption';

/** 市场树受保护层级：根(0)的直接(1)与二级(2)市场用户的空白席位不可删除。 */
const PROTECTED_MARKET_DEPTH = 2;

export interface AdminUserStats {
  /** 创业专区微信实付合计（分）。 */
  startupPaidFen: number;
  /** 创业专区下单总金额（应付，含运费与积分/余额抵扣部分，分）。 */
  startupPayableFen: number;
  /** 商城专区微信实付合计（分）。 */
  mallPaidFen: number;
  /** 商城专区下单总金额（应付，分）。 */
  mallPayableFen: number;
  /** 创业专区已支付订单笔数。 */
  startupPaidOrders: number;
  /** 商城专区已支付订单笔数。 */
  mallPaidOrders: number;
  /** 创业专区已支付商品件数（报单资格数）。 */
  startupPaidUnits: number;
  /** 商城专区已支付商品件数。 */
  mallPaidUnits: number;
  /** 可提现账户余额（分，含冻结）。 */
  withdrawableBalanceFen: number;
  /** 积分账户余额（分，含冻结）。 */
  pointsBalanceFen: number;
  /** 消费金账户余额（分，含冻结）。 */
  consumptionBalanceFen: number;
  /** 累计提现金额（分，按已打款结算单合计）。 */
  totalWithdrawnFen: number;
  /** 直接邀请人数（邀请树上以该用户为上级的节点数）。 */
  inviteeCount: number;
  /** 附加身份（会员/普通为基底，不在其中）。 */
  identities: string[];
}

export interface BlankUserSeatView {
  targetUserId: string;
  slot: number;
}

export interface BlankUserView {
  userId: string;
  /** H5 账号密码登录用的账号。 */
  account: string;
  nickname: string;
  inviterId: string;
  inviterNickname: string;
  seated: boolean;
  seat: BlankUserSeatView | null;
}

export interface AdminUserView extends AdminUserStats {
  id: bigint;
  status: string;
  nickname: string;
  avatarUrl: string | null;
  phone: string | null;
  inviteCode: string | null;
  member: boolean;
  kycVerified: boolean;
  /** 是否为后台创建的空白用户（带账号密码登录凭据），仅这类用户可被删除。 */
  blankUser: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AdminUserPage {
  items: AdminUserView[];
  total: number;
  page: number;
  pageSize: number;
}

/**
 * 停用只把 status 改成 disabled，使用户不能登录。
 * 不取消会员，不删除市场树席位，也不做奖励冲正。
 */
@Injectable()
export class AdminUsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly kyc: KycService,
    private readonly trees: TreesService,
  ) {}

  async list(query: {
    id?: bigint;
    nickname?: string;
    phone?: string;
    minPointsFen?: bigint;
    page: number;
    pageSize: number;
  }): Promise<AdminUserPage> {
    const where: Prisma.UserWhereInput = {};
    if (query.id !== undefined) {
      where.id = query.id;
    }
    if (query.nickname) {
      where.nickname = { contains: query.nickname };
    }
    if (query.phone) {
      where.phone = query.phone;
    }
    if (query.minPointsFen !== undefined) {
      const holders = await this.prisma.walletAccount.findMany({
        where: { walletType: WALLET_POINTS, balanceFen: { gte: query.minPointsFen } },
        select: { userId: true },
      });
      const ids = holders.map((row) => row.userId);
      if (query.id !== undefined && !ids.some((id) => id === query.id)) {
        return { items: [], total: 0, page: query.page, pageSize: query.pageSize };
      }
      if (query.id === undefined) {
        where.id = { in: ids };
      }
    }
    const [total, rows] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      items: await this.decorate(rows),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async get(id: bigint): Promise<AdminUserView> {
    const user = await this.requireUser(id);
    const [view] = await this.decorate([user]);
    if (!view) {
      throw new NotFoundException('用户不存在');
    }
    return view;
  }

  async disable(id: bigint): Promise<AdminUserView> {
    return this.setStatus(id, USER_STATUS_DISABLED);
  }

  async enable(id: bigint): Promise<AdminUserView> {
    return this.setStatus(id, USER_STATUS_ACTIVE);
  }

  async getKyc(id: bigint): Promise<KycView> {
    await this.requireUser(id);
    return this.kyc.getForUser(id);
  }

  /**
   * 创建空白用户：指定邀请者建立邀请关系，昵称缺省取「邀请者昵称+占座」，
   * 写入账号密码登录凭据（缺省密码 123456）。指定市场节点时免报单入座，
   * 目标必须是邀请者本人或邀请者市场子树内的节点，且未满 3 个下级。
   * 整个过程一个事务：入座校验失败时连同用户一起回滚。
   */
  async createBlank(
    operatorAdminId: bigint,
    dto: {
      inviterId: string;
      account?: string;
      nickname?: string;
      password?: string;
      seatTargetUserId?: string;
    },
  ): Promise<BlankUserView> {
    const inviterId = BigInt(dto.inviterId);
    const now = await this.clock.now();
    return this.prisma.$transaction(async (tx) => {
      const inviter = await tx.user.findUnique({ where: { id: inviterId } });
      if (!inviter || inviter.status !== USER_STATUS_ACTIVE) {
        throw new BadRequestException('邀请者不存在或已停用');
      }
      const inviterInvite = await tx.inviteTreeNode.findUnique({ where: { userId: inviterId } });
      if (!inviterInvite) {
        throw new BadRequestException('邀请者缺少邀请关系，不能作为邀请者');
      }
      const nickname = (dto.nickname ?? '').trim() || `${inviter.nickname}占座`;
      if (nickname.length > 64) {
        throw new BadRequestException('昵称不能超过 64 个字符');
      }
      const password = dto.password?.trim() || '123456';
      const user = await tx.user.create({
        data: {
          status: USER_STATUS_ACTIVE,
          nickname,
          avatarUrl: null,
          phone: null,
          inviteCode: null,
          member: false,
          seated: false,
          messagesReadAt: null,
          createdAt: now,
          updatedAt: now,
        },
      });
      const account = dto.account?.trim() || `u${user.id.toString()}`;
      try {
        await tx.userPasswordCredential.create({
          data: {
            userId: user.id,
            account,
            passwordHash: await hashPassword(password),
            createdAt: now,
            updatedAt: now,
          },
        });
      } catch (error) {
        if (isUniqueConflict(error)) {
          throw new BadRequestException(`登录账号 ${account} 已存在，请换一个`);
        }
        throw error;
      }
      await tx.inviteTreeNode.create({
        data: {
          userId: user.id,
          parentUserId: inviterId,
          depth: inviterInvite.depth + 1,
          path: `${inviterInvite.path}${user.id.toString()}/`,
          joinedAt: now,
        },
      });
      let seat: BlankUserSeatView | null = null;
      if (dto.seatTargetUserId) {
        const targetUserId = BigInt(dto.seatTargetUserId);
        const target = await tx.marketTreeNode.findUnique({ where: { userId: targetUserId } });
        if (!target) {
          throw new BadRequestException('目标市场节点不存在或尚未入座');
        }
        const inviterMarket = await tx.marketTreeNode.findUnique({ where: { userId: inviterId } });
        const inRange =
          target.userId === inviterId ||
          (inviterMarket !== null && target.path.startsWith(inviterMarket.path));
        if (!inRange) {
          throw new BadRequestException('目标市场节点不在邀请者的市场范围内，不能指定');
        }
        if (target.childCount >= MARKET_TREE_SLOTS.length) {
          throw new BadRequestException('目标市场已满 3 个下级，请先摘除其中一个市场腾出空位');
        }
        const { node: placed, slot } = await this.trees.seatAt(tx, user.id, targetUserId, now);
        await tx.marketTreeOperation.create({
          data: {
            opType: 'seat',
            operatorAdminId,
            sourceUserId: user.id,
            targetUserId,
            subtreeSize: 1,
            snapshot: JSON.stringify({
              opType: 'seat',
              operatorAdminId: operatorAdminId.toString(),
              userId: user.id.toString(),
              parentUserId: targetUserId.toString(),
              slot,
              depth: placed.depth,
              path: placed.path,
              createdBy: 'blank-user',
            }),
            createdAt: now,
          },
        });
        seat = { targetUserId: targetUserId.toString(), slot };
      }
      return {
        userId: user.id.toString(),
        account,
        nickname,
        inviterId: inviterId.toString(),
        inviterNickname: inviter.nickname,
        seated: seat !== null,
        seat,
      };
    });
  }

  /**
   * 删除后台创建的空白用户（创建用户功能的反向操作）。
   * 仅允许删除带账号密码凭据的用户（即后台创建的空白用户）；
   * 删除前逐项检查：没有订单、没有邀请下级、市场树中无下级、
   * 无职位/奖励台账/钱包流水/余额/提现/实名/收货地址/银行卡/支付密码/在籍身份等业务数据。
   * 已入座且无下级时先摘除市场树席位（腾出槽位、归还上级 childCount）再删用户。
   * 整个过程一个事务，任何一项不满足都整体回滚。
   */
  async deleteBlank(operatorAdminId: bigint, userId: bigint): Promise<{ deleted: true }> {
    const now = await this.clock.now();
    try {
      await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.findUnique({ where: { id: userId } });
        if (!user) {
          throw new NotFoundException('用户不存在');
        }
        // 只有后台创建的空白用户才有账号密码登录凭据，普通注册用户不允许在这里删除。
        const credential = await tx.userPasswordCredential.findUnique({ where: { userId } });
        if (!credential) {
          throw new BadRequestException('只能删除后台创建的空白用户');
        }
        await this.assertNoBusinessData(tx, userId);
        // 已入座且无下级（assertNoBusinessData 已保证）：先摘除市场树席位。
        const seat = await tx.marketTreeNode.findUnique({ where: { userId } });
        if (seat) {
          await tx.marketTreeOpenSlot.deleteMany({ where: { parentUserId: userId } });
          await tx.marketTreeNode.delete({ where: { userId } });
          if (seat.parentUserId !== null) {
            await tx.marketTreeNode.update({
              where: { userId: seat.parentUserId },
              data: { childCount: { decrement: 1 } },
            });
            // 必须先删掉席位行再重建空位，否则被删节点仍会被算作已占用。
            await this.trees.refreshOpenSlotsFor(tx, seat.parentUserId);
          }
        }
        await tx.userPasswordCredential.delete({ where: { userId } });
        await tx.userMessage.deleteMany({ where: { userId } });
        await tx.userIdentity.deleteMany({ where: { userId } });
        await tx.walletAccount.deleteMany({ where: { userId } });
        await tx.inviteTreeNode.delete({ where: { userId } });
        await tx.user.delete({ where: { id: userId } });
        await tx.marketTreeOperation.create({
          data: {
            opType: 'delete-blank-user',
            operatorAdminId,
            sourceUserId: userId,
            targetUserId: userId,
            subtreeSize: 0,
            snapshot: JSON.stringify({
              opType: 'delete-blank-user',
              operatorAdminId: operatorAdminId.toString(),
              userId: userId.toString(),
              account: credential.account,
              nickname: user.nickname,
              hadSeat: seat !== null,
              seatParentUserId: seat?.parentUserId?.toString() ?? null,
              seatSlot: seat?.slot ?? null,
            }),
            createdAt: now,
          },
        });
      });
    } catch (error) {
      // 兜底：漏检的外键引用（如红包、联创流水等冷门表）也会在这里被拦下，不会误删。
      if (isForeignKeyViolation(error)) {
        throw new BadRequestException('该用户存在其他关联数据，不能删除');
      }
      throw error;
    }
    return { deleted: true };
  }

  /** 逐项检查空白用户身上不能残留的业务数据，任何一项命中都拒绝删除。 */
  private async assertNoBusinessData(
    tx: Prisma.TransactionClient,
    userId: bigint,
  ): Promise<void> {
    const checks: Array<[Promise<unknown>, string]> = [
      [tx.order.findFirst({ where: { userId } }), '该用户存在订单记录，不能删除'],
      [
        tx.inviteTreeNode.findFirst({ where: { parentUserId: userId } }),
        '该用户存在邀请的下级会员，不能删除',
      ],
      [tx.userPosition.findFirst({ where: { userId } }), '该用户存在职位记录，不能删除'],
      [tx.rewardLedgerEntry.findFirst({ where: { userId } }), '该用户存在奖励台账记录，不能删除'],
      [tx.walletLedgerEntry.findFirst({ where: { userId } }), '该用户存在钱包流水，不能删除'],
      [tx.walletHold.findFirst({ where: { userId } }), '该用户存在资金冻结记录，不能删除'],
      [
        tx.withdrawalApplication.findFirst({ where: { userId } }),
        '该用户存在提现申请记录，不能删除',
      ],
      [
        tx.withdrawalSettlement.findFirst({ where: { userId } }),
        '该用户存在提现结算记录，不能删除',
      ],
      [tx.userKyc.findFirst({ where: { userId } }), '该用户存在实名认证记录，不能删除'],
      [tx.userAddress.findFirst({ where: { userId } }), '该用户存在收货地址，不能删除'],
      [tx.userBankAccount.findFirst({ where: { userId } }), '该用户存在银行卡记录，不能删除'],
      [tx.userPaymentPassword.findUnique({ where: { userId } }), '该用户已设置支付密码，不能删除'],
      [
        tx.cofounderEnrollment.findFirst({ where: { userId } }),
        '该用户存在联创在籍记录，不能删除',
      ],
      [tx.studioEnrollment.findFirst({ where: { userId } }), '该用户存在工作室在籍记录，不能删除'],
      [
        tx.opsTeamEnrollment.findFirst({ where: { userId } }),
        '该用户存在运营团队在籍记录，不能删除',
      ],
      [
        tx.positionDividendRecord.findFirst({ where: { userId } }),
        '该用户存在职位分红记录，不能删除',
      ],
      [tx.redPacketSignup.findFirst({ where: { userId } }), '该用户存在红包活动记录，不能删除'],
      [tx.redPacketClaim.findFirst({ where: { userId } }), '该用户存在红包领取记录，不能删除'],
      [tx.redPacketPayout.findFirst({ where: { userId } }), '该用户存在红包派发记录，不能删除'],
      [tx.startupSubOrder.findFirst({ where: { userId } }), '该用户存在创业订单明细，不能删除'],
    ];
    for (const [query, message] of checks) {
      if (await query) {
        throw new BadRequestException(message);
      }
    }
    const node = await tx.marketTreeNode.findUnique({ where: { userId } });
    if (node && node.depth <= PROTECTED_MARKET_DEPTH) {
      // 根账户的直接(1)与二级(2)市场用户受保护，即使没有任何下级也不允许删除。
      throw new BadRequestException('市场树前两层的用户受保护，不能删除');
    }
    if (node && node.childCount > 0) {
      throw new BadRequestException('该用户在市场树中存在下级会员，不能删除');
    }
    const wallets = await tx.walletAccount.findMany({ where: { userId } });
    if (wallets.some((wallet) => wallet.balanceFen !== 0n)) {
      throw new BadRequestException('该用户钱包余额不为零，不能删除');
    }
  }

  private async setStatus(id: bigint, status: string): Promise<AdminUserView> {
    const user = await this.requireUser(id);
    const now = await this.clock.now();
    const updated =
      user.status === status
        ? user
        : await this.prisma.user.update({
            where: { id },
            data: { status, updatedAt: now },
          });
    const [view] = await this.decorate([updated]);
    if (!view) {
      throw new NotFoundException('用户不存在');
    }
    return view;
  }

  private async requireUser(id: bigint): Promise<User> {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) {
      throw new NotFoundException('用户不存在');
    }
    return user;
  }

  private async decorate(users: User[]): Promise<AdminUserView[]> {
    if (users.length === 0) {
      return [];
    }
    const ids = users.map((user) => user.id);
    const [kycRows, stats, credentialRows, treeRows] = await Promise.all([
      this.prisma.userKyc.findMany({
        where: { userId: { in: ids }, status: KYC_STATUS_VERIFIED },
      }),
      this.collectStats(ids, users),
      this.prisma.userPasswordCredential.findMany({
        where: { userId: { in: ids } },
        select: { userId: true },
      }),
      // 市场树席位：层级 ≤ 2（根账户的直接与二级市场用户）受保护，不可删除。
      this.prisma.marketTreeNode.findMany({
        where: { userId: { in: ids } },
        select: { userId: true, depth: true },
      }),
    ]);
    const verified = new Set(kycRows.map((row) => row.userId.toString()));
    const credentials = new Set(credentialRows.map((row) => row.userId.toString()));
    const protectedByDepth = new Set(
      treeRows.filter((row) => row.depth <= PROTECTED_MARKET_DEPTH).map((row) => row.userId.toString()),
    );
    // blankUser = 后台创建（有密码凭据）且不在市场树前两层。
    // 业务数据的有无由 deleteBlank 的 assertNoBusinessData 在删除时兜底校验。
    const isBlank = (id: string): boolean =>
      credentials.has(id) && !protectedByDepth.has(id);
    return users.map((user) => ({
      id: user.id,
      status: user.status,
      nickname: user.nickname,
      avatarUrl: user.avatarUrl,
      phone: user.phone,
      inviteCode: user.inviteCode,
      member: user.member,
      kycVerified: verified.has(user.id.toString()),
      ...(stats.get(user.id.toString()) ?? emptyStats()),
      blankUser: isBlank(user.id.toString()),
      createdAt: user.createdAt.toISOString(),
      updatedAt: user.updatedAt.toISOString(),
    }));
  }

  /**
   * 按当前页用户聚合订单、钱包、身份与提现统计。
   * 钱包余额本身已物化在 wallet_accounts；订单/提现/身份走页级索引查询，
   * 不在用户表上冗余计数（写入点太多，容易与真实流水不一致）。
   */
  private async collectStats(
    ids: bigint[],
    users: User[],
  ): Promise<Map<string, AdminUserStats>> {
    const seatedById = new Map(users.map((user) => [user.id.toString(), user.seated]));
    const stats = new Map<string, AdminUserStats>();
    for (const id of ids) {
      stats.set(id.toString(), emptyStats());
    }
    await this.collectOrders(ids, stats);
    await this.collectWallets(ids, stats);
    await this.collectIdentities(ids, seatedById, stats);
    await this.collectWithdrawn(ids, stats);
    await this.collectInvitees(ids, stats);
    return stats;
  }

  private async collectOrders(
    ids: bigint[],
    stats: Map<string, AdminUserStats>,
  ): Promise<void> {
    const orderRows = await this.prisma.order.findMany({
      where: { userId: { in: ids }, status: { in: PAID_ORDER_STATUSES } },
    });
    const itemRows =
      orderRows.length > 0
        ? await this.prisma.orderItem.findMany({
            where: { orderId: { in: orderRows.map((order) => order.id) } },
          })
        : [];
    const orderByItem = new Map(
      orderRows.map((order) => [
        order.id.toString(),
        { userId: order.userId.toString(), zone: order.zone as string },
      ]),
    );
    for (const item of itemRows) {
      const order = orderByItem.get(item.orderId.toString());
      if (!order) {
        continue;
      }
      const entry = stats.get(order.userId);
      if (!entry) {
        continue;
      }
      if (order.zone === PRODUCT_ZONE_STARTUP) {
        entry.startupPaidUnits += item.quantity;
      } else if (order.zone === PRODUCT_ZONE_MALL) {
        entry.mallPaidUnits += item.quantity;
      }
    }
    for (const order of orderRows) {
      const entry = stats.get(order.userId.toString());
      if (!entry) {
        continue;
      }
      if (order.zone === PRODUCT_ZONE_STARTUP) {
        entry.startupPaidOrders += 1;
        entry.startupPaidFen += order.wechatFen;
        entry.startupPayableFen += order.payAmountFen;
      } else if (order.zone === PRODUCT_ZONE_MALL) {
        entry.mallPaidOrders += 1;
        entry.mallPaidFen += order.wechatFen;
        entry.mallPayableFen += order.payAmountFen;
      }
    }
  }

  private async collectWallets(
    ids: bigint[],
    stats: Map<string, AdminUserStats>,
  ): Promise<void> {
    const wallets = await this.prisma.walletAccount.findMany({
      where: { userId: { in: ids } },
    });
    for (const wallet of wallets) {
      const entry = stats.get(wallet.userId.toString());
      if (!entry) {
        continue;
      }
      const balance = Number(wallet.balanceFen);
      if (wallet.walletType === WALLET_WITHDRAWABLE) {
        entry.withdrawableBalanceFen = balance;
      } else if (wallet.walletType === WALLET_POINTS) {
        entry.pointsBalanceFen = balance;
      } else if (wallet.walletType === WALLET_CONSUMPTION) {
        entry.consumptionBalanceFen = balance;
      }
    }
  }

  private async collectIdentities(
    ids: bigint[],
    seatedById: Map<string, boolean>,
    stats: Map<string, AdminUserStats>,
  ): Promise<void> {
    // 身份基底：已入座=会员，未入座=普通。联创/工作室/运营团队按在籍记录叠加。
    for (const [id, seated] of seatedById) {
      const entry = stats.get(id);
      if (entry) {
        entry.identities = seated ? ['member'] : ['normal'];
      }
    }
    const [cofounders, studios, opsTeam] = await Promise.all([
      this.prisma.cofounderEnrollment.findMany({
        where: { userId: { in: ids }, status: COFOUNDER_STATUS_ACTIVE },
      }),
      this.prisma.studioEnrollment.findMany({
        where: { userId: { in: ids }, status: STUDIO_STATUS_ACTIVE },
      }),
      this.prisma.opsTeamEnrollment.findMany({
        where: { userId: { in: ids }, status: OPS_TEAM_STATUS_ACTIVE },
      }),
    ]);
    for (const row of cofounders) {
      const entry = stats.get(row.userId.toString());
      if (entry && !entry.identities.includes('cofounder')) {
        entry.identities.push('cofounder');
      }
    }
    for (const row of studios) {
      const entry = stats.get(row.userId.toString());
      if (entry && !entry.identities.includes('studio')) {
        entry.identities.push('studio');
      }
    }
    for (const row of opsTeam) {
      const entry = stats.get(row.userId.toString());
      if (entry && !entry.identities.includes('ops_team')) {
        entry.identities.push('ops_team');
      }
    }
  }

  private async collectWithdrawn(
    ids: bigint[],
    stats: Map<string, AdminUserStats>,
  ): Promise<void> {
    const settlements = await this.prisma.withdrawalSettlement.findMany({
      where: { userId: { in: ids }, outcome: WITHDRAWAL_PAID },
    });
    for (const row of settlements) {
      const entry = stats.get(row.userId.toString());
      if (entry) {
        entry.totalWithdrawnFen += Number(row.amountFen);
      }
    }
  }

  private async collectInvitees(
    ids: bigint[],
    stats: Map<string, AdminUserStats>,
  ): Promise<void> {
    const inviteRows = await this.prisma.inviteTreeNode.findMany({
      where: { parentUserId: { in: ids } },
    });
    for (const node of inviteRows) {
      if (node.parentUserId === null) {
        continue;
      }
      const entry = stats.get(node.parentUserId.toString());
      if (entry) {
        entry.inviteeCount += 1;
      }
    }
  }
}

function emptyStats(): AdminUserStats {
  return {
    startupPaidFen: 0,
    startupPayableFen: 0,
    mallPaidFen: 0,
    mallPayableFen: 0,
    startupPaidOrders: 0,
    mallPaidOrders: 0,
    startupPaidUnits: 0,
    mallPaidUnits: 0,
    withdrawableBalanceFen: 0,
    pointsBalanceFen: 0,
    consumptionBalanceFen: 0,
    totalWithdrawnFen: 0,
    inviteeCount: 0,
    identities: ['normal'],
  };
}
