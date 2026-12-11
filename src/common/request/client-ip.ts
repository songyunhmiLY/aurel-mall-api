import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';

const storage = new AsyncLocalStorage<string>();

const IP_PATTERN = /^[0-9a-fA-F:.]{1,64}$/;

function clean(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) {
    return null;
  }
  const candidate = raw.split(',')[0]?.trim() ?? '';
  return IP_PATTERN.test(candidate) ? candidate : null;
}

export function extractClientIp(req: Request): string | null {
  return (
    clean(req.header('x-real-ip')) ??
    clean(req.header('x-forwarded-for')) ??
    null
  );
}

export function runWithClientIp(req: Request, res: Response, next: NextFunction): void {
  const ip = extractClientIp(req);
  if (ip) {
    storage.run(ip, () => next());
    return;
  }
  next();
}

export function currentClientIp(): string | null {
  return storage.getStore() ?? null;
}
