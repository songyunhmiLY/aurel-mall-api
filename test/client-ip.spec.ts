import type { Request } from 'express';
import {
  currentClientIp,
  extractClientIp,
  runWithClientIp,
} from '../src/common/request/client-ip';

function reqWith(headers: Record<string, string | string[]>): Request {
  return {
    header: (name: string) => headers[name.toLowerCase()],
  } as unknown as Request;
}

describe('client IP extraction', () => {
  it('prefers X-Real-IP written by the reverse proxy', () => {
    expect(
      extractClientIp(
        reqWith({ 'x-real-ip': '203.0.113.9', 'x-forwarded-for': '198.51.100.2' }),
      ),
    ).toBe('203.0.113.9');
  });

  it('falls back to the first X-Forwarded-For hop', () => {
    expect(
      extractClientIp(reqWith({ 'x-forwarded-for': '198.51.100.2, 10.0.0.1' })),
    ).toBe('198.51.100.2');
  });

  it('supports IPv6 and returns null for absent or junk headers', () => {
    expect(extractClientIp(reqWith({ 'x-real-ip': '2001:db8::1' }))).toBe('2001:db8::1');
    expect(extractClientIp(reqWith({}))).toBeNull();
    expect(extractClientIp(reqWith({ 'x-real-ip': 'not-an-ip<script>' }))).toBeNull();
  });

  it('exposes the IP only inside the request context', () => {
    expect(currentClientIp()).toBeNull();
    let seen: string | null = 'unset';
    runWithClientIp(reqWith({ 'x-real-ip': '203.0.113.9' }), {} as never, () => {
      seen = currentClientIp();
    });
    expect(seen).toBe('203.0.113.9');
    expect(currentClientIp()).toBeNull();
  });
});
