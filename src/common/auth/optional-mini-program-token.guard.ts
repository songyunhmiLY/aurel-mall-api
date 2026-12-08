import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { MiniProgramTokenService } from './mini-program-token.service';
import { USER_STATUS_ACTIVE } from './user-status';
import type { UserPrincipal } from './user-principal';

type UserRequest = Request & { user?: UserPrincipal };

/**
 * 公开只读接口的「可选鉴权」：
 * - 没带 token（游客）：放行，request.user 留空；
 * - 带了有效 token：解析并注入 request.user，供后续按用户定制；
 * - 带了 token 但无效/过期/用户停用：仍按 401 拒绝，避免把失效凭据当游客静默处理。
 *
 * 只用于首页轮播/文章、商品列表/详情、福利入口这类不依赖用户身份的只读接口。
 * 任何写操作、资金、身份相关接口必须用 MiniProgramTokenGuard 强制登录。
 */
@Injectable()
export class OptionalMiniProgramTokenGuard implements CanActivate {
  constructor(
    private readonly tokens: MiniProgramTokenService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<UserRequest>();
    const token = readBearer(request.header('authorization'));
    if (!token) {
      return true;
    }
    const payload = await this.tokens.verify(token);
    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || user.status !== USER_STATUS_ACTIVE) {
      throw new UnauthorizedException('登录已失效');
    }
    request.user = {
      id: user.id,
      nickname: user.nickname,
      phone: user.phone,
      status: user.status,
    };
    return true;
  }
}

function readBearer(header: string | undefined): string | null {
  if (!header) {
    return null;
  }
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) {
    return null;
  }
  return token;
}
