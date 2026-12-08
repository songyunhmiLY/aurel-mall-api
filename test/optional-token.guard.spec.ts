import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import type { PrismaService } from '../src/common/prisma/prisma.service';
import { OptionalMiniProgramTokenGuard } from '../src/common/auth/optional-mini-program-token.guard';
import { buildStage1 } from './support/stage1-harness';

interface TestRequest {
  header: (name: string) => string | undefined;
  user?: { id: bigint; nickname: string; phone: string | null; status: string };
}

function context(authorization?: string) {
  const request: TestRequest = {
    header: (name: string) => (name === 'authorization' ? authorization : undefined),
  };
  return {
    request,
    execution: {
      switchToHttp: () => ({ getRequest: () => request }),
    } as ExecutionContext,
  };
}

describe('optional mini-program token guard (public read endpoints)', () => {
  it('lets guests through without a token and leaves request.user empty', async () => {
    const stage = buildStage1();
    const guard = new OptionalMiniProgramTokenGuard(
      stage.tokens,
      stage.db as unknown as PrismaService,
    );
    const ctx = context();

    await expect(guard.canActivate(ctx.execution)).resolves.toBe(true);
    expect(ctx.request.user).toBeUndefined();
  });

  it('does not treat a non-Bearer header as a token', async () => {
    const stage = buildStage1();
    const guard = new OptionalMiniProgramTokenGuard(
      stage.tokens,
      stage.db as unknown as PrismaService,
    );
    const ctx = context('Basic abc');

    await expect(guard.canActivate(ctx.execution)).resolves.toBe(true);
    expect(ctx.request.user).toBeUndefined();
  });

  it('injects the user for a valid token', async () => {
    const stage = buildStage1();
    await stage.users.onModuleInit();
    stage.wechat.logins.set('code-guard', { openid: 'guard-openid', unionid: null });
    stage.wechat.phones.set('phone-guard', '13900139000');
    const first = await stage.users.loginOrRegisterWithPhone('code-guard', 'phone-guard', '访客');
    if (first.status !== 'need_register') throw new Error('expected a new user');
    const session = await stage.users.registerWithTicket(first.registerTicket, '000000');

    const guard = new OptionalMiniProgramTokenGuard(
      stage.tokens,
      stage.db as unknown as PrismaService,
    );
    const ctx = context(`Bearer ${session.token}`);

    await expect(guard.canActivate(ctx.execution)).resolves.toBe(true);
    expect(ctx.request.user?.id).toBe(session.user.id);
    expect(ctx.request.user?.status).toBe('active');
  });

  it('still rejects an invalid or expired token rather than downgrading to guest', async () => {
    const stage = buildStage1();
    const guard = new OptionalMiniProgramTokenGuard(
      stage.tokens,
      stage.db as unknown as PrismaService,
    );

    await expect(guard.canActivate(context('Bearer not-a-token').execution)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
