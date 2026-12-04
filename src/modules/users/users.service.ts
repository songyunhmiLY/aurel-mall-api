import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import type { Prisma, User, UserIdentity } from '@prisma/client';
import { MiniProgramTokenService } from '../../common/auth/mini-program-token.service';
import { hashPassword, verifyPassword } from '../../common/auth/password-hasher';
import { USER_STATUS_ACTIVE } from '../../common/auth/user-status';
import { ClockService } from '../../common/clock/clock.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { AppEnv } from '../../config/app-env';
import { APP_ENV } from '../../config/tokens';
import { MARKET_TREE_SLOTS } from '../rewards/trees/market-tree.constants';
import {
  IDENTITY_PROVIDERS,
  LEGACY_ROOT_INVITE_CODE,
  ROOT_IDENTITY_IDENTIFIER,
  ROOT_INVITE_CODE,
  ROOT_NICKNAME,
} from './identity.constants';
import { SettingsService } from '../settings/settings.service';
import { WechatMiniClient } from './wechat-mini.client';

/** 微信注册用户的默认昵称；getUserProfile 已废弃，真实昵称靠 input type=nickname 快速填入。 */
const DEFAULT_MINI_NICKNAME = '微信用户';

export interface UserSessionView {
  id: bigint;
  nickname: string;
  avatarUrl: string | null;
  phone: string | null;
  inviteCode: string | null;
  member: boolean;
  status: string;
}

export interface UserSessionResult {
  token: string;
  tokenType: 'Bearer';
  expiresAt: string;
  user: UserSessionView;
  /** 商城开放开关：true 时普通会员也能购买会员商城产品。 */
  mallOpenToNonMembers: boolean;
}

const PREVIEW_SUBJECT = /^[A-Za-z0-9._-]{1,64}$/;

/**
 * 小程序登录、开发预览登录、手机号绑定、邀请码登记，以及官方根账户。
 * 登录不接收邀请码。邀请上级只在 bindInviter 写一次，入座不会改它。
 * 会员 = 用户行上的 member 标记，入座时和席位、邀请码一起写入。
 */
@Injectable()
export class UsersService implements OnModuleInit {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly tokens: MiniProgramTokenService,
    private readonly wechat: WechatMiniClient,
    private readonly settings: SettingsService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  async onModuleInit(): Promise<void> {
    const existing = await this.findRootIdentity();
    if (existing) {
      await this.renameLegacyRootInviteCode(existing.userId);
      this.logger.log('system root account already exists');
      return;
    }
    const now = await this.clock.now();
    try {
      await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            status: USER_STATUS_ACTIVE,
            nickname: ROOT_NICKNAME,
            avatarUrl: null,
            phone: null,
            inviteCode: ROOT_INVITE_CODE,
            member: true,
            seated: true,
            createdAt: now,
            updatedAt: now,
          },
        });
        await tx.userIdentity.create({
          data: {
            userId: user.id,
            provider: IDENTITY_PROVIDERS.systemRoot,
            identifier: ROOT_IDENTITY_IDENTIFIER,
            unionId: null,
            createdAt: now,
          },
        });
        const path = `/${user.id.toString()}/`;
        await tx.inviteTreeNode.create({
          data: {
            userId: user.id,
            parentUserId: null,
            depth: 0,
            path,
            joinedAt: now,
          },
        });
        await tx.marketTreeNode.create({
          data: {
            userId: user.id,
            parentUserId: null,
            slot: null,
            childCount: 0,
            depth: 0,
            path,
            placedAt: now,
          },
        });
        await tx.marketTreeOpenSlot.createMany({
          data: MARKET_TREE_SLOTS.map((slot) => ({
            parentUserId: user.id,
            slot,
            parentDepth: 0,
            parentPath: path,
            openCount: MARKET_TREE_SLOTS.length,
          })),
        });
      });
    } catch (error) {
      if (isUniqueConflict(error)) {
        const raced = await this.findRootIdentity();
        if (raced) {
          return;
        }
      }
      throw error;
    }
    this.logger.log('bootstrapped system root account');
  }

  /** 已落库的根邀请码 ROOT 改成 000000。000000 只属于根账户。 */
  private async renameLegacyRootInviteCode(userId: bigint): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.inviteCode !== LEGACY_ROOT_INVITE_CODE) {
      return;
    }
    const now = await this.clock.now();
    await this.prisma.user.update({
      where: { id: userId },
      data: { inviteCode: ROOT_INVITE_CODE, updatedAt: now },
    });
  }

  /**
   * 用已有会员的邀请码写邀请上级。不写席位，也不改已经存在的上级。
   * 邀请人必须是未停用的会员。根账户不走这里。
   */
  async bindInviter(
    userId: bigint,
    inviteCode: string,
  ): Promise<{
    inviteCode: string;
    inviterId: bigint;
  }> {
    const code = inviteCode.trim();
    if (!/^\d{6}$/.test(code)) {
      throw new BadRequestException('邀请码不正确');
    }
    const now = await this.clock.now();
    try {
      return await this.prisma.$transaction(async (tx) =>
        this.bindInviterInTx(tx, userId, code, now),
      );
    } catch (error) {
      if (isUniqueConflict(error)) {
        throw new ConflictException('邀请关系已存在');
      }
      throw error;
    }
  }

  /** 校验并建立邀请关系（调用方事务内）。bindInviter 与一键登录注册共用。 */
  private async bindInviterInTx(
    tx: Prisma.TransactionClient,
    userId: bigint,
    code: string,
    now: Date,
  ): Promise<{
    inviteCode: string;
    inviterId: bigint;
  }> {
    const user = await tx.user.findUnique({ where: { id: userId } });
    if (!user || user.status !== USER_STATUS_ACTIVE) {
      throw new UnauthorizedException('登录已失效');
    }
    const existing = await tx.inviteTreeNode.findUnique({ where: { userId } });
    if (existing) {
      throw new ConflictException('邀请关系已存在');
    }
    const inviter = await tx.user.findFirst({ where: { inviteCode: code } });
    if (!inviter) {
      throw new BadRequestException('邀请码不正确');
    }
    if (inviter.id === userId) {
      throw new BadRequestException('不能填写自己的邀请码');
    }
    if (!inviter.member) {
      throw new BadRequestException('非会员不能作为邀请人');
    }
    if (inviter.status !== USER_STATUS_ACTIVE) {
      throw new BadRequestException('邀请人已停用');
    }
    const parent = await tx.inviteTreeNode.findUnique({ where: { userId: inviter.id } });
    if (!parent) {
      throw new BadRequestException('邀请码不正确');
    }
    const path = `${parent.path}${userId.toString()}/`;
    if (path.length > 2048) {
      throw new BadRequestException('邀请码不正确');
    }
    await tx.inviteTreeNode.create({
      data: {
        userId,
        parentUserId: inviter.id,
        depth: parent.depth + 1,
        path,
        joinedAt: now,
      },
    });
    return { inviteCode: code, inviterId: inviter.id };
  }

  /** 读用户行上的会员标记。入座时会把它和 seated 一起写成 true。 */
  async isMember(userId: bigint): Promise<boolean> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    return user?.member === true;
  }

  /** 更新昵称。配合小程序 input type=nickname 微信昵称快速填入。 */
  async updateProfile(userId: bigint, nickname: string): Promise<{ nickname: string }> {
    const trimmed = nickname.trim();
    if (trimmed.length < 1 || trimmed.length > 32) {
      throw new BadRequestException('昵称长度需在 1~32 个字符之间');
    }
    const user = await this.requireActiveUser(userId);
    if (user.nickname === trimmed) {
      return { nickname: trimmed };
    }
    const now = await this.clock.now();
    await this.prisma.user.update({
      where: { id: userId },
      data: { nickname: trimmed, updatedAt: now },
    });
    return { nickname: trimmed };
  }

  async loginWithMiniProgram(code: string): Promise<UserSessionResult> {
    const trimmed = code.trim();
    if (trimmed.length < 1 || trimmed.length > 128) {
      throw new BadRequestException('登录码不正确');
    }
    const session = await this.wechat.exchangeLoginCode(trimmed);
    const identity = await this.findIdentity(IDENTITY_PROVIDERS.wechatMini, session.openid);
    if (identity) {
      const user = await this.requireActiveUser(identity.userId);
      if (session.unionid && identity.unionId !== session.unionid) {
        // 只记在这条 openid 身份上，不按 unionid 查找或合并其他用户。
        await this.prisma.userIdentity.update({
          where: { id: identity.id },
          data: { unionId: session.unionid },
        });
      }
      return this.issue(user);
    }
    const now = await this.clock.now();
    try {
      const user = await this.prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            status: USER_STATUS_ACTIVE,
            nickname: DEFAULT_MINI_NICKNAME,
            avatarUrl: null,
            phone: null,
            inviteCode: null,
            member: false,
            seated: false,
            createdAt: now,
            updatedAt: now,
          },
        });
        await tx.userIdentity.create({
          data: {
            userId: created.id,
            provider: IDENTITY_PROVIDERS.wechatMini,
            identifier: session.openid,
            unionId: session.unionid,
            createdAt: now,
          },
        });
        return created;
      });
      return this.issue(user);
    } catch (error) {
      if (!isUniqueConflict(error)) {
        throw error;
      }
      const raced = await this.findIdentity(IDENTITY_PROVIDERS.wechatMini, session.openid);
      if (!raced) {
        throw error;
      }
      const user = await this.requireActiveUser(raced.userId);
      return this.issue(user);
    }
  }

  /**
   * 小程序一键登录/注册：登录 code 与手机号 code 在同一次点按中提交。
   * 手机号必填（未绑定手机号不允许登录或注册）。
   * 新用户必须携带有效邀请码，建号与邀请关系在同一事务内完成；
   * 已注册用户登录时忽略邀请码。
   */
  async loginOrRegisterWithPhone(
    code: string,
    phoneCode: string,
    nickname?: string,
    inviteCode?: string,
  ): Promise<UserSessionResult> {
    const trimmed = code.trim();
    if (trimmed.length < 1 || trimmed.length > 128) {
      throw new BadRequestException('登录码不正确');
    }
    const trimmedPhoneCode = phoneCode.trim();
    if (trimmedPhoneCode.length < 1 || trimmedPhoneCode.length > 256) {
      throw new BadRequestException('手机号凭证不正确');
    }
    const session = await this.wechat.exchangeLoginCode(trimmed);
    const phone = await this.wechat.exchangePhoneCode(trimmedPhoneCode);
    const nicknameDraft = nickname?.trim();
    const identity = await this.findIdentity(IDENTITY_PROVIDERS.wechatMini, session.openid);
    if (identity) {
      let user = await this.requireActiveUser(identity.userId);
      if (session.unionid && identity.unionId !== session.unionid) {
        await this.prisma.userIdentity.update({
          where: { id: identity.id },
          data: { unionId: session.unionid },
        });
      }
      // 补绑/更新手机号；昵称只在用户还是默认「微信用户」时采纳快速填入值，
      // 避免把用户自定义过的昵称覆盖掉。
      const updates: { phone?: string; nickname?: string; updatedAt?: Date } = {};
      if (user.phone !== phone) {
        updates.phone = phone;
      }
      if (nicknameDraft && user.nickname === DEFAULT_MINI_NICKNAME && nicknameDraft !== DEFAULT_MINI_NICKNAME) {
        updates.nickname = nicknameDraft;
      }
      if (Object.keys(updates).length > 0) {
        updates.updatedAt = await this.clock.now();
        user = await this.prisma.user.update({ where: { id: user.id }, data: updates });
      }
      return this.issue(user);
    }
    // 新用户注册：邀请码必填且必须有效，与建号同一事务，任何一步失败整体回滚。
    const invite = inviteCode?.trim() ?? '';
    if (!/^\d{6}$/.test(invite)) {
      throw new BadRequestException('请填写 6 位数字邀请码完成注册');
    }
    const now = await this.clock.now();
    try {
      const user = await this.prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            status: USER_STATUS_ACTIVE,
            nickname: nicknameDraft || DEFAULT_MINI_NICKNAME,
            avatarUrl: null,
            phone,
            inviteCode: null,
            member: false,
            seated: false,
            createdAt: now,
            updatedAt: now,
          },
        });
        await tx.userIdentity.create({
          data: {
            userId: created.id,
            provider: IDENTITY_PROVIDERS.wechatMini,
            identifier: session.openid,
            unionId: session.unionid,
            createdAt: now,
          },
        });
        await this.bindInviterInTx(tx, created.id, invite, now);
        return created;
      });
      return this.issue(user);
    } catch (error) {
      if (isUniqueConflict(error)) {
        const raced = await this.findIdentity(IDENTITY_PROVIDERS.wechatMini, session.openid);
        if (raced) {
          const user = await this.requireActiveUser(raced.userId);
          return this.issue(user);
        }
      }
      throw error;
    }
  }

  /**
   * 开发预览身份。开关关闭时直接拒绝，不看主机名或来源 IP，也不创建用户。
   * 不代替 wx.login，也不走微信网站应用 OAuth。
   */
  async loginPreview(subject: string): Promise<UserSessionResult> {
    if (!this.env.allowPreviewAuth) {
      throw new ForbiddenException('预览登录未启用，本次操作已忽略');
    }
    const identifier = subject.trim();
    if (!PREVIEW_SUBJECT.test(identifier)) {
      throw new BadRequestException('预览身份标识不正确');
    }
    const identity = await this.findIdentity(IDENTITY_PROVIDERS.preview, identifier);
    if (identity) {
      const user = await this.requireActiveUser(identity.userId);
      return this.issue(user);
    }
    const now = await this.clock.now();
    try {
      const user = await this.prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            status: USER_STATUS_ACTIVE,
            nickname: identifier,
            avatarUrl: null,
            phone: null,
            inviteCode: null,
            member: false,
            seated: false,
            createdAt: now,
            updatedAt: now,
          },
        });
        await tx.userIdentity.create({
          data: {
            userId: created.id,
            provider: IDENTITY_PROVIDERS.preview,
            identifier,
            unionId: null,
            createdAt: now,
          },
        });
        return created;
      });
      return this.issue(user);
    } catch (error) {
      if (!isUniqueConflict(error)) {
        throw error;
      }
      const raced = await this.findIdentity(IDENTITY_PROVIDERS.preview, identifier);
      if (!raced) {
        throw error;
      }
      const user = await this.requireActiveUser(raced.userId);
      return this.issue(user);
    }
  }

  /**
   * 把微信手机号组件返回的号码写到当前用户。
   * 不把手机号当成登录键，也不按手机号合并其他账号。
   */
  async bindWechatPhone(userId: bigint, code: string): Promise<{ phone: string }> {
    const trimmed = code.trim();
    if (trimmed.length < 1 || trimmed.length > 256) {
      throw new BadRequestException('手机号凭证不正确');
    }
    const phone = await this.wechat.exchangePhoneCode(trimmed);
    const now = await this.clock.now();
    await this.prisma.user.update({
      where: { id: userId },
      data: { phone, updatedAt: now },
    });
    return { phone };
  }

  /**
   * 账号密码登录。凭据由后台「创建空白用户」写入（默认密码 123456）。
   * 账号不存在时也走一次哈希校验，避免通过响应时间探测账号。
   */
  async loginWithPassword(account: string, password: string): Promise<UserSessionResult> {
    const trimmedAccount = account.trim();
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(trimmedAccount) || password.length < 1 || password.length > 64) {
      throw new BadRequestException('账号或密码不正确');
    }
    const credential = await this.prisma.userPasswordCredential.findUnique({
      where: { account: trimmedAccount },
    });
    const probe = await verifyPassword(
      credential?.passwordHash ?? (await this.dummyPasswordHash()),
      password,
    );
    if (!credential || !probe) {
      throw new UnauthorizedException('账号或密码不正确');
    }
    const user = await this.requireActiveUser(credential.userId);
    return this.issue(user);
  }

  private dummyPasswordHash(): Promise<string> {
    this.dummyHash ??= hashPassword('not-a-login-password');
    return this.dummyHash;
  }

  private dummyHash: Promise<string> | null = null;

  private async issue(user: User): Promise<UserSessionResult> {
    const issued = await this.tokens.issue(user.id);
    return {
      token: issued.token,
      tokenType: 'Bearer',
      expiresAt: issued.expiresAt.toISOString(),
      user: {
        id: user.id,
        nickname: user.nickname,
        avatarUrl: user.avatarUrl,
        phone: user.phone,
        inviteCode: user.inviteCode,
        member: await this.isMember(user.id),
        status: user.status,
      },
      mallOpenToNonMembers: await this.settings.isMallOpenToNonMembers(),
    };
  }

  private async requireActiveUser(userId: bigint): Promise<User> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.status !== USER_STATUS_ACTIVE) {
      throw new UnauthorizedException('账号已停用');
    }
    return user;
  }

  private findIdentity(provider: string, identifier: string): Promise<UserIdentity | null> {
    return this.prisma.userIdentity.findUnique({
      where: { provider_identifier: { provider, identifier } },
    });
  }

  private findRootIdentity(): Promise<UserIdentity | null> {
    return this.findIdentity(IDENTITY_PROVIDERS.systemRoot, ROOT_IDENTITY_IDENTIFIER);
  }
}

function isUniqueConflict(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
}
