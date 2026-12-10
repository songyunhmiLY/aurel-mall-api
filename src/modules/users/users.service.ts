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
import { createHmac, timingSafeEqual } from 'node:crypto';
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
import {
  SmsCodeService,
  normalizePhone,
  type SendSmsCodeResult,
} from '../sms/sms-code.service';
import { WechatMiniClient } from './wechat-mini.client';

/** 微信注册用户的默认昵称；getUserProfile 已废弃，真实昵称靠 input type=nickname 快速填入。 */
const DEFAULT_MINI_NICKNAME = '微信用户';

/** 注册凭证类型标记与有效期。凭证只在阶段一刚验证完时签发，短时效即可。 */
const REGISTER_TICKET_TYPE = 'mini-reg';
const SMS_REGISTER_TICKET_TYPE = 'sms-reg';
/** 认领凭证：新微信 + 已注册手机号，凭短信验证码把 openid 认领到既有账号。 */
const MINI_CLAIM_TICKET_TYPE = 'mini-claim';
const REGISTER_TICKET_TTL_SECONDS = 15 * 60;

interface MiniRegisterTicketPayload {
  typ: typeof REGISTER_TICKET_TYPE;
  openid: string;
  unionId: string | null;
  phone: string;
  nickname: string | null;
  iat: number;
  exp: number;
}

interface MiniClaimTicketPayload {
  typ: typeof MINI_CLAIM_TICKET_TYPE;
  openid: string;
  unionId: string | null;
  phone: string;
  nickname: string | null;
  iat: number;
  exp: number;
}

/** H5 短信资料补全凭证：验证码已在阶段一验证过，昵称/邀请码/密码在阶段二提交。 */
interface SmsRegisterTicketPayload {
  typ: typeof SMS_REGISTER_TICKET_TYPE;
  phone: string;
  /** true = 已注册但资料未补全；false = 全新用户。 */
  existing: boolean;
  iat: number;
  exp: number;
}

/** H5 登录密码：6–64 位，不含空白字符。 */
const LOGIN_PASSWORD_PATTERN = /^\S{6,64}$/;

function assertLoginPassword(password: string): string {
  const value = password.trim();
  if (!LOGIN_PASSWORD_PATTERN.test(value)) {
    throw new BadRequestException('密码需为 6–64 位且不含空格');
  }
  return value;
}

type RegisterTicketPayload =
  | MiniRegisterTicketPayload
  | SmsRegisterTicketPayload
  | MiniClaimTicketPayload;

/** 凭证里的手机号必须是规范化后的 11 位号码，防止伪造载荷写入异常号码。 */
const TICKET_PHONE_PATTERN = /^1[3-9]\d{9}$/;

/** 签发注册凭证时的载荷；iat / exp 由签发函数补齐。 */
type RegisterTicketInput =
  | {
      typ: typeof REGISTER_TICKET_TYPE;
      openid: string;
      unionId: string | null;
      phone: string;
      nickname: string | null;
    }
  | {
      typ: typeof SMS_REGISTER_TICKET_TYPE;
      phone: string;
      existing: boolean;
    }
  | {
      typ: typeof MINI_CLAIM_TICKET_TYPE;
      openid: string;
      unionId: string | null;
      phone: string;
      nickname: string | null;
    };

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
  /** H5 是否已设置登录密码；false 时登录后必须强制设置。 */
  passwordSet: boolean;
}

/**
 * 一键登录的两阶段结果：
 *   - ok：已注册用户（含刚完成注册的），直接返回会话；
 *   - need_register：系统里没有这个微信号的用户，凭 registerTicket 去注册页填邀请码。
 */
export type MiniLoginWithPhoneResult =
  | ({ status: 'ok' } & UserSessionResult)
  | {
      status: 'need_register';
      registerTicket: string;
      /** 阶段一已授权的手机号，打码展示。 */
      phoneMasked: string;
      /** 阶段一快速填入的昵称，注册时随凭证写入用户。 */
      nickname: string | null;
    }
  | {
      status: 'need_verify';
      /** 认领凭证：含 openid 与已注册手机号，凭短信验证码认领。 */
      claimTicket: string;
      phoneMasked: string;
      nickname: string | null;
    };

/**
 * H5 短信登录两阶段结果：
 *   - ok：已注册且昵称/邀请码/密码齐全，直接登录；
 *   - need_profile：验证码已通过，但资料未齐；同一页面补全三项。
 *     existing 区分全新用户与资料不全的老用户，后端回填已设置项。
 */
export type SmsLoginResult =
  | ({ status: 'ok' } & UserSessionResult)
  | {
      status: 'need_profile';
      registerTicket: string;
      /** 阶段一已验证的手机号，打码展示。 */
      phoneMasked: string;
      /** true = 老用户补全资料；false = 全新用户注册。 */
      existing: boolean;
      /** 已设置的昵称；未设置为 null。 */
      nickname: string | null;
      /** 已绑定的邀请人邀请码；未绑定为 null。前端回填且锁定。 */
      inviteCode: string | null;
      /** 是否已设置登录密码。 */
      passwordSet: boolean;
    };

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
    private readonly smsCodes: SmsCodeService,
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

  /**
   * 旧版仅 wx.login 的登录。系统强制所有用户都由邀请注册产生，
   * 这里不再自动建号：新用户会被引导到一键登录（手机号授权）+ 邀请码注册流程。
   */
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
    throw new UnauthorizedException('账号尚未注册，请使用微信一键登录完成注册');
  }

  /**
   * 小程序一键登录（两阶段的第一阶段）：登录 code 与手机号 code 在同一次点按中提交。
   * 手机号必填。按 openid 判断：
   *   - 已有用户 → 直接登录返回会话；
   *   - 全新用户 → 不建号，返回短期注册凭证（need_register），
   *     用户必须到注册页填写邀请码（第二阶段）才算完成注册。
   * 系统不存在「没有邀请人的用户」。
   */
  async loginOrRegisterWithPhone(
    code: string,
    phoneCode: string,
    nickname?: string,
  ): Promise<MiniLoginWithPhoneResult> {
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
    const nicknameDraft = nickname?.trim() || null;
    const identity = await this.findIdentity(IDENTITY_PROVIDERS.wechatMini, session.openid);
    if (identity) {
      const issued = await this.loginExistingIdentity(identity, session.unionid, phone, nicknameDraft);
      return { status: 'ok', ...issued };
    }
    // 新微信：手机号已属于某个账号时，不能直接建号，也不能凭号码放行。
    // 发认领凭证让用户在登录页用短信验证码证明自己是该号码的主人，
    // 验证通过后才把这个 openid 绑到既有账号（见 claimMiniAccount）。
    const phoneOwner = await this.findUserByPhone(phone);
    if (phoneOwner) {
      const claimTicket = await this.issueRegisterTicket({
        typ: MINI_CLAIM_TICKET_TYPE,
        openid: session.openid,
        unionId: session.unionid ?? null,
        phone,
        nickname: nicknameDraft,
      });
      return {
        status: 'need_verify',
        claimTicket,
        phoneMasked: maskPhone(phone),
        nickname: nicknameDraft,
      };
    }
    // 全新手机号：不建号。注册凭证只在这台服务器能验，15 分钟内有效。
    const registerTicket = await this.issueRegisterTicket({
      typ: REGISTER_TICKET_TYPE,
      openid: session.openid,
      unionId: session.unionid ?? null,
      phone,
      nickname: nicknameDraft,
    });
    return {
      status: 'need_register',
      registerTicket,
      phoneMasked: maskPhone(phone),
      nickname: nicknameDraft,
    };
  }

  /**
   * 两阶段的第二阶段：凭注册凭证 + 邀请码完成注册。
   * 凭证在阶段一登录时签发（含 openid、手机号、昵称），有效期 15 分钟。
   * 建号、微信身份、邀请绑定在同一事务内完成，任何一步失败整体回滚，不留半成品账号。
   */
  async registerWithTicket(ticket: string, inviteCode: string): Promise<UserSessionResult> {
    const trimmedTicket = ticket.trim();
    if (trimmedTicket.length < 16 || trimmedTicket.length > 4096) {
      throw new BadRequestException('注册凭证无效，请重新登录');
    }
    const payload = await this.verifyRegisterTicket(trimmedTicket);
    if (payload.typ !== REGISTER_TICKET_TYPE) {
      throw new BadRequestException('注册凭证无效，请重新登录');
    }
    const identity = await this.findIdentity(IDENTITY_PROVIDERS.wechatMini, payload.openid);
    if (identity) {
      // 凭证被重复使用（或并发注册竞态），但用户已存在：直接当作登录。
      const user = await this.requireActiveUser(identity.userId);
      return this.issue(user);
    }
    const invite = inviteCode.trim();
    if (!/^\d{6}$/.test(invite)) {
      throw new BadRequestException('请填写 6 位数字邀请码完成注册');
    }
    // 微信授权号码已经是别人的 H5 登录号：不建号、不合并，避免两个账号串成一个人。
    const phoneOwner = await this.findUserByPhone(payload.phone);
    if (phoneOwner) {
      throw new ConflictException('该手机号已注册，请直接登录');
    }
    const now = await this.clock.now();
    try {
      const user = await this.prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            status: USER_STATUS_ACTIVE,
            nickname: payload.nickname || DEFAULT_MINI_NICKNAME,
            avatarUrl: null,
            phone: payload.phone,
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
            identifier: payload.openid,
            unionId: payload.unionId,
            createdAt: now,
          },
        });
        await this.bindInviterInTx(tx, created.id, invite, now);
        return created;
      });
      return this.issue(user);
    } catch (error) {
      if (isUniqueConflict(error)) {
        const raced = await this.findIdentity(IDENTITY_PROVIDERS.wechatMini, payload.openid);
        if (raced) {
          const user = await this.requireActiveUser(raced.userId);
          return this.issue(user);
        }
      }
      throw error;
    }
  }

  /**
   * 认领场景发送短信验证码：号码取自认领凭证，前端无需知道完整手机号。
   * 凭证必须是有效的 mini-claim 且号码仍属于某个账号，避免给任意号码发码。
   */
  async sendMiniClaimCode(ticket: string): Promise<SendSmsCodeResult> {
    const trimmedTicket = ticket.trim();
    if (trimmedTicket.length < 16 || trimmedTicket.length > 4096) {
      throw new BadRequestException('认领凭证无效，请重新登录');
    }
    const payload = await this.verifyRegisterTicket(trimmedTicket);
    if (payload.typ !== MINI_CLAIM_TICKET_TYPE) {
      throw new BadRequestException('认领凭证无效，请重新登录');
    }
    const phoneOwner = await this.findUserByPhone(payload.phone);
    if (!phoneOwner) {
      throw new BadRequestException('该手机号尚未注册，请重新登录');
    }
    return this.smsCodes.sendCode(payload.phone);
  }

  /**
   * 新微信 + 已注册手机号的认领：短信验证码证明本人后，把 openid 绑到既有账号并登录。
   * 验证码通过是唯一放行条件——光靠授权到的号码不能证明是当前用户本人的。
   * 账号已存在（H5 老用户换微信、或并发重放）时不新建，直接完成认领/登录。
   * 认领后昵称不覆盖既有值；手机号本就是该账号的，不动。
   */
  async claimMiniAccount(ticket: string, code: string): Promise<UserSessionResult> {
    const trimmedTicket = ticket.trim();
    if (trimmedTicket.length < 16 || trimmedTicket.length > 4096) {
      throw new BadRequestException('认领凭证无效，请重新登录');
    }
    const payload = await this.verifyRegisterTicket(trimmedTicket);
    if (payload.typ !== MINI_CLAIM_TICKET_TYPE) {
      throw new BadRequestException('认领凭证无效，请重新登录');
    }
    // 先校验短信验证码；错误码不会消费，用户可重试（SmsCodeService 自带错误次数上限）。
    await this.smsCodes.verifyCode(payload.phone, code.trim());

    const existingIdentity = await this.findIdentity(IDENTITY_PROVIDERS.wechatMini, payload.openid);
    if (existingIdentity) {
      const user = await this.requireActiveUser(existingIdentity.userId);
      await this.smsCodes.consumeCode(payload.phone);
      return this.issue(user);
    }
    const phoneOwner = await this.findUserByPhone(payload.phone);
    if (!phoneOwner) {
      throw new BadRequestException('该手机号尚未注册，请重新登录');
    }
    const active = await this.requireActiveUser(phoneOwner.id);
    const now = await this.clock.now();
    try {
      const user = await this.prisma.$transaction(async (tx) => {
        await tx.userIdentity.create({
          data: {
            userId: active.id,
            provider: IDENTITY_PROVIDERS.wechatMini,
            identifier: payload.openid,
            unionId: payload.unionId,
            createdAt: now,
          },
        });
        return active;
      });
      await this.smsCodes.consumeCode(payload.phone);
      return this.issue(user);
    } catch (error) {
      if (isUniqueConflict(error)) {
        const raced = await this.findIdentity(IDENTITY_PROVIDERS.wechatMini, payload.openid);
        if (raced) {
          const user = await this.requireActiveUser(raced.userId);
          await this.smsCodes.consumeCode(payload.phone);
          return this.issue(user);
        }
      }
      throw error;
    }
  }

  /** 已注册用户登录：更新 unionid/手机号，只在还是默认昵称时采纳快速填入值。 */
  private async loginExistingIdentity(
    identity: UserIdentity,
    unionid: string | null | undefined,
    phone: string,
    nicknameDraft: string | null,
  ): Promise<UserSessionResult> {
    let user = await this.requireActiveUser(identity.userId);
    if (unionid && identity.unionId !== unionid) {
      await this.prisma.userIdentity.update({
        where: { id: identity.id },
        data: { unionId: unionid },
      });
    }
    const updates: { phone?: string; nickname?: string; updatedAt?: Date } = {};
    if (user.phone !== phone) {
      const owner = await this.findUserByPhone(phone);
      if (!owner || owner.id === user.id) {
        updates.phone = phone;
      } else {
        // 该微信授权号码已绑定另一个账号：保留原号码，绝不自动合并。
        this.logger.warn(
          `wechat mini login kept existing phone: ${maskPhone(phone)} belongs to user ${owner.id}`,
        );
      }
    }
    if (
      nicknameDraft &&
      user.nickname === DEFAULT_MINI_NICKNAME &&
      nicknameDraft !== DEFAULT_MINI_NICKNAME
    ) {
      updates.nickname = nicknameDraft;
    }
    if (Object.keys(updates).length > 0) {
      updates.updatedAt = await this.clock.now();
      user = await this.prisma.user.update({ where: { id: user.id }, data: updates });
    }
    return this.issue(user);
  }

  /**
   * 注册凭证：HMAC-SHA256 签名的 base64url 载荷，无状态、15 分钟。
   * typ 区分小程序与短信两种来源；重放时按各自登录键命中已注册用户，不会再建一个号。
   */
  private async issueRegisterTicket(payload: RegisterTicketInput): Promise<string> {
    // 凭证有效期属于安全时效，用系统真实时间，不受仿真台业务时钟影响。
    const nowSec = Math.floor((await this.clock.realNow()).getTime() / 1000);
    const body = base64urlJson({
      ...payload,
      iat: nowSec,
      exp: nowSec + REGISTER_TICKET_TTL_SECONDS,
    });
    const signature = createHmac('sha256', this.env.miniProgramTokenSecret)
      .update(body)
      .digest('base64url');
    return `${body}.${signature}`;
  }

  private async verifyRegisterTicket(ticket: string): Promise<RegisterTicketPayload> {
    const parts = ticket.split('.');
    const [body, signature] = parts;
    if (parts.length !== 2 || !body || !signature) {
      throw new BadRequestException('注册凭证无效，请重新登录');
    }
    const expected = createHmac('sha256', this.env.miniProgramTokenSecret)
      .update(body)
      .digest('base64url');
    const actualBuf = Buffer.from(signature);
    const expectedBuf = Buffer.from(expected);
    if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
      throw new BadRequestException('注册凭证无效，请重新登录');
    }
    let payload: Partial<RegisterTicketPayload>;
    try {
      payload = JSON.parse(
        Buffer.from(body, 'base64url').toString('utf8'),
      ) as Partial<RegisterTicketPayload>;
    } catch {
      throw new BadRequestException('注册凭证无效，请重新登录');
    }
    const invalid = (): never => {
      throw new BadRequestException('注册凭证无效，请重新登录');
    };
    const nowSec = Math.floor((await this.clock.realNow()).getTime() / 1000);
    if (
      typeof payload.exp !== 'number' ||
      typeof payload.phone !== 'string' ||
      !TICKET_PHONE_PATTERN.test(payload.phone)
    ) {
      return invalid();
    }
    if (nowSec >= payload.exp) {
      throw new BadRequestException('注册凭证已过期，请重新登录');
    }
    const iat = typeof payload.iat === 'number' ? payload.iat : 0;
    if (payload.typ === REGISTER_TICKET_TYPE || payload.typ === MINI_CLAIM_TICKET_TYPE) {
      if (
        typeof payload.openid !== 'string' ||
        payload.openid.length < 1 ||
        (payload.nickname !== null &&
          payload.nickname !== undefined &&
          typeof payload.nickname !== 'string')
      ) {
        return invalid();
      }
      return {
        typ: payload.typ,
        openid: payload.openid,
        unionId:
          typeof payload.unionId === 'string' && payload.unionId.length > 0
            ? payload.unionId
            : null,
        phone: payload.phone,
        nickname:
          typeof payload.nickname === 'string' && payload.nickname.length > 0
            ? payload.nickname
            : null,
        iat,
        exp: payload.exp,
      };
    }
    if (payload.typ === SMS_REGISTER_TICKET_TYPE) {
      if (typeof payload.existing !== 'boolean') {
        return invalid();
      }
      return {
        typ: SMS_REGISTER_TICKET_TYPE,
        phone: payload.phone,
        existing: payload.existing,
        iat,
        exp: payload.exp,
      };
    }
    return invalid();
  }

  // ---------------------------------------------------------------------------
  // H5 短信登录
  // ---------------------------------------------------------------------------

  /** 发送短信验证码。通道未配置时由 SmsCodeService 返回 503，不影响其他登录方式。 */
  sendSmsCode(phone: string): Promise<SendSmsCodeResult> {
    return this.smsCodes.sendCode(phone);
  }

  /**
   * H5 短信登录（第一阶段）：先按手机号判断新老用户与资料完整度，再校验验证码。
   * 验证码只发送一次；验证通过后由短期凭证承载「已验证」状态，
   * 未齐全时同一页面补全三项，不需要重新获取验证码。
   */
  async loginWithSmsCode(phone: string, code: string): Promise<SmsLoginResult> {
    const normalized = normalizePhone(phone);
    const found = await this.findUserByPhone(normalized);
    // 资料状态在读验证码之前算好：老用户缺任一项都不能直接登录。
    const active = found ? await this.requireActiveUser(found.id) : null;
    const profile = active ? await this.smsProfileStatus(active) : null;
    await this.smsCodes.verifyCode(normalized, code.trim());
    if (active && profile?.complete) {
      await this.smsCodes.consumeCode(normalized);
      return { status: 'ok', ...(await this.issue(active)) };
    }
    const registerTicket = await this.issueRegisterTicket({
      typ: SMS_REGISTER_TICKET_TYPE,
      phone: normalized,
      existing: Boolean(found),
    });
    return {
      status: 'need_profile',
      registerTicket,
      phoneMasked: maskPhone(normalized),
      existing: Boolean(found),
      nickname: profile?.nickname ?? null,
      inviteCode: profile?.inviteCode ?? null,
      passwordSet: profile?.passwordSet ?? false,
    };
  }

  /**
   * H5 短信用户的资料完整度：昵称非空、已绑定邀请人、已设置登录密码。
   * 老用户缺任一项都要回到登录页补全，三项齐全才能直接登录。
   */
  private async smsProfileStatus(user: User): Promise<{
    nickname: string | null;
    inviteCode: string | null;
    passwordSet: boolean;
    complete: boolean;
  }> {
    const [node, credential] = await Promise.all([
      this.prisma.inviteTreeNode.findUnique({ where: { userId: user.id } }),
      this.prisma.userPasswordCredential.findUnique({ where: { userId: user.id } }),
    ]);
    let inviteCode: string | null = null;
    if (node?.parentUserId != null) {
      const inviter = await this.prisma.user.findUnique({ where: { id: node.parentUserId } });
      inviteCode = inviter?.inviteCode ?? null;
    }
    const nickname = user.nickname.trim() ? user.nickname : null;
    const passwordSet = Boolean(credential);
    return {
      nickname,
      inviteCode,
      passwordSet,
      complete: Boolean(nickname && inviteCode && passwordSet),
    };
  }

  /**
   * H5 短信登录第二阶段：凭证 + 昵称 + 邀请码 + 两次密码。
   * 凭证在阶段一验证码通过后签发，15 分钟有效；验证码只发一次、此处不重复校验。
   * 全新用户建号，老用户只补全缺失项（已绑定的邀请码不可更改）；都要求三项齐全。
   * 建号/补全与邀请绑定在同一事务内，失败整体回滚，成功后消费验证码。
   * 手机号就是登录键，不额外创建 user_identities 行。
   */
  async registerWithSmsTicket(
    ticket: string,
    inviteCode: string,
    nickname: string,
    password: string,
    passwordConfirm: string,
  ): Promise<UserSessionResult> {
    const trimmedTicket = ticket.trim();
    if (trimmedTicket.length < 16 || trimmedTicket.length > 4096) {
      throw new BadRequestException('注册凭证无效，请重新登录');
    }
    const payload = await this.verifyRegisterTicket(trimmedTicket);
    if (payload.typ !== SMS_REGISTER_TICKET_TYPE) {
      throw new BadRequestException('注册凭证无效，请重新登录');
    }
    const invite = inviteCode.trim();
    if (!/^\d{6}$/.test(invite)) {
      throw new BadRequestException('请填写 6 位数字邀请码');
    }
    const name = nickname.trim();
    if (!/^\S{1,32}$/s.test(name)) {
      throw new BadRequestException('昵称长度需在 1~32 个字符之间');
    }
    const plainPassword = assertLoginPassword(password);
    if (plainPassword !== passwordConfirm.trim()) {
      throw new BadRequestException('两次输入的密码不一致');
    }
    const passwordHash = await hashPassword(plainPassword);
    // 凭证重放或并发注册：号码已有账号时走补全/登录，不重复建号。
    const existing = await this.findUserByPhone(payload.phone);
    let user: User;
    if (existing) {
      const active = await this.requireActiveUser(existing.id);
      const profile = await this.smsProfileStatus(active);
      if (profile.complete) {
        await this.smsCodes.consumeCode(payload.phone);
        return this.issue(active);
      }
      if (profile.inviteCode && profile.inviteCode !== invite) {
        throw new BadRequestException('邀请码已设置，不能更改');
      }
      const now = await this.clock.now();
      user = await this.prisma.$transaction(async (tx) => {
        if (!profile.nickname) {
          await tx.user.update({
            where: { id: active.id },
            data: { nickname: name, updatedAt: now },
          });
        }
        if (!profile.inviteCode) {
          await this.bindInviterInTx(tx, active.id, invite, now);
        }
        if (profile.passwordSet) {
          await tx.userPasswordCredential.update({
            where: { userId: active.id },
            data: { account: payload.phone, passwordHash, updatedAt: now },
          });
        } else {
          await tx.userPasswordCredential.create({
            data: {
              userId: active.id,
              account: payload.phone,
              passwordHash,
              createdAt: now,
              updatedAt: now,
            },
          });
        }
        return profile.nickname ? active : { ...active, nickname: name };
      });
      await this.smsCodes.consumeCode(payload.phone);
      return this.issue(user);
    }
    const takenAccount = await this.prisma.userPasswordCredential.findUnique({
      where: { account: payload.phone },
    });
    if (takenAccount) {
      throw new BadRequestException('登录账号已被占用，请换一个手机号');
    }
    const now = await this.clock.now();
    try {
      user = await this.prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            status: USER_STATUS_ACTIVE,
            nickname: name,
            avatarUrl: null,
            phone: payload.phone,
            inviteCode: null,
            member: false,
            seated: false,
            createdAt: now,
            updatedAt: now,
          },
        });
        await tx.userPasswordCredential.create({
          data: {
            userId: created.id,
            account: payload.phone,
            passwordHash,
            createdAt: now,
            updatedAt: now,
          },
        });
        await this.bindInviterInTx(tx, created.id, invite, now);
        return created;
      });
    } catch (error) {
      if (isUniqueConflict(error)) {
        // 手机号唯一约束被并发注册抢先：当作登录，不重复建号。
        const raced = await this.findUserByPhone(payload.phone);
        if (raced) {
          const active = await this.requireActiveUser(raced.id);
          await this.smsCodes.consumeCode(payload.phone);
          return this.issue(active);
        }
        throw new BadRequestException('登录账号已被占用，请换一个手机号');
      }
      throw error;
    }
    await this.smsCodes.consumeCode(payload.phone);
    return this.issue(user);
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
    const current = await this.requireActiveUser(userId);
    if (current.phone !== phone) {
      const owner = await this.findUserByPhone(phone);
      if (owner && owner.id !== userId) {
        throw new ConflictException('该手机号已绑定其他账号');
      }
    }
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

  /** 用现有登录令牌恢复用户资料，并签发续期后的令牌。 */
  async refreshSession(userId: bigint): Promise<UserSessionResult> {
    return this.issue(await this.requireActiveUser(userId));
  }

  /** H5 设置页读取登录密码是否已设置。 */
  async hasLoginPassword(userId: bigint): Promise<boolean> {
    const credential = await this.prisma.userPasswordCredential.findUnique({
      where: { userId },
    });
    return Boolean(credential);
  }

  /**
   * 短信验证后设置或重设 H5 登录密码。手机号即登录账号；
   * 验证码校验通过后才写库，成功后消费验证码。
   */
  async setLoginPassword(
    userId: bigint,
    code: string,
    password: string,
  ): Promise<UserSessionResult> {
    const user = await this.requireActiveUser(userId);
    if (!user.phone) {
      throw new BadRequestException('未绑定手机号，无法短信验证');
    }
    const plain = assertLoginPassword(password);
    await this.smsCodes.verifyCode(user.phone, code.trim());
    const passwordHash = await hashPassword(plain);
    const now = await this.clock.now();
    const existing = await this.prisma.userPasswordCredential.findUnique({ where: { userId } });
    try {
      if (existing) {
        await this.prisma.userPasswordCredential.update({
          where: { userId },
          data: { account: user.phone, passwordHash, updatedAt: now },
        });
      } else {
        await this.prisma.userPasswordCredential.create({
          data: {
            userId,
            account: user.phone,
            passwordHash,
            createdAt: now,
            updatedAt: now,
          },
        });
      }
    } catch (error) {
      if (isUniqueConflict(error)) {
        throw new BadRequestException('登录账号已被占用');
      }
      throw error;
    }
    await this.smsCodes.consumeCode(user.phone);
    return this.issue(user);
  }

  private dummyPasswordHash(): Promise<string> {
    this.dummyHash ??= hashPassword('not-a-login-password');
    return this.dummyHash;
  }

  private dummyHash: Promise<string> | null = null;

  private async issue(user: User): Promise<UserSessionResult> {
    const issued = await this.tokens.issue(user.id);
    const [credential, member, mallOpenToNonMembers] = await Promise.all([
      this.prisma.userPasswordCredential.findUnique({ where: { userId: user.id } }),
      this.isMember(user.id),
      this.settings.isMallOpenToNonMembers(),
    ]);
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
        member,
        status: user.status,
      },
      mallOpenToNonMembers,
      passwordSet: Boolean(credential),
    };
  }

  async inviteCodeOf(userId: bigint): Promise<string | null> {
    const user = await this.requireActiveUser(userId);
    return user.inviteCode;
  }

  private async requireActiveUser(userId: bigint): Promise<User> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.status !== USER_STATUS_ACTIVE) {
      throw new UnauthorizedException('账号已停用');
    }
    return user;
  }

  /** 手机号是 H5 登录键，唯一索引保证最多命中一个用户。 */
  private findUserByPhone(phone: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { phone } });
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

function base64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

/** 手机号打码：138****8000。只用于注册页展示已授权的号码。 */
function maskPhone(phone: string): string {
  if (phone.length < 7) return '****';
  return `${phone.slice(0, 3)}****${phone.slice(-4)}`;
}
