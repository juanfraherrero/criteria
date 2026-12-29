import {
  createHmac,
  randomBytes,
  scrypt as scryptCb,
  timingSafeEqual,
} from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb) as (
  pw: string,
  salt: Buffer,
  len: number,
  opts: object,
) => Promise<Buffer>;

// The viewer's master password is stored only as a scrypt hash, in a form
// that survives a .env file and compose interpolation (no `$`):
//   scrypt:<N>:<r>:<p>:<salt base64url>:<hash base64url>
const N = 1 << 15;
const R = 8;
const P = 1;
const LEN = 32;
const MAXMEM = 64 * 1024 * 1024;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, LEN, {
    N,
    r: R,
    p: P,
    maxmem: MAXMEM,
  });
  return [
    'scrypt',
    N,
    R,
    P,
    salt.toString('base64url'),
    hash.toString('base64url'),
  ].join(':');
}

export function isPasswordHash(value: string): boolean {
  return /^scrypt:\d+:\d+:\d+:[\w-]+:[\w-]+$/.test(value);
}

export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const [kind, n, r, p, salt, hash] = stored.split(':');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64url');
  const got = await scrypt(
    password,
    Buffer.from(salt, 'base64url'),
    expected.length,
    {
      N: Number(n),
      r: Number(r),
      p: Number(p),
      maxmem: MAXMEM,
    },
  );
  return got.length === expected.length && timingSafeEqual(got, expected);
}

// A viewer session is a cookie holding its expiry, organization and user,
// signed with UI_SESSION_SECRET: nothing to store server-side, and changing
// the secret signs everyone out. Membership is checked again on every request
// (UiSessionGuard), so removing someone takes effect at once.
//   <expiry ms>.<organization id>.<user id, or "-" for the master password>.<mac>
export const SESSION_COOKIE = 'criteria_ui';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const REMEMBERED_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const sign = (secret: string, payload: string) =>
  createHmac('sha256', secret).update(payload).digest('base64url');

export interface UiSession {
  organizationId: string;
  userId: string | null; // null: signed in with the master password
}

export function issueSession(
  secret: string,
  who: UiSession,
  rememberMe = false,
  now = Date.now(),
) {
  const maxAge = rememberMe ? REMEMBERED_SESSION_TTL_MS : SESSION_TTL_MS;
  const payload = `${now + maxAge}.${who.organizationId}.${who.userId ?? '-'}`;
  return { token: `${payload}.${sign(secret, payload)}`, maxAge };
}

export function readSession(
  secret: string,
  token: string | undefined,
  now = Date.now(),
): UiSession | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 4) return null;
  const [exp, org, user, mac] = parts;
  if (!/^\d+$/.test(exp) || !UUID.test(org)) return null;
  if (user !== '-' && !UUID.test(user)) return null;
  const expected = Buffer.from(sign(secret, `${exp}.${org}.${user}`));
  const got = Buffer.from(mac);
  if (
    got.length !== expected.length ||
    !timingSafeEqual(got, expected) ||
    Number(exp) <= now
  )
    return null;
  return { organizationId: org, userId: user === '-' ? null : user };
}

export function sessionIsValid(
  secret: string,
  token: string | undefined,
  now = Date.now(),
): boolean {
  return readSession(secret, token, now) !== null;
}

// Failed logins per IP: 5 per 15 minutes, then 429 until the window passes.
export class LoginLimiter {
  private readonly failures = new Map<string, number[]>();
  constructor(
    private readonly max = 5,
    private readonly windowMs = 15 * 60 * 1000,
  ) {}

  blocked(ip: string, now = Date.now()): boolean {
    const recent = (this.failures.get(ip) ?? []).filter(
      (t) => now - t < this.windowMs,
    );
    this.failures.set(ip, recent);
    return recent.length >= this.max;
  }

  fail(ip: string, now = Date.now()): void {
    this.failures.set(ip, [...(this.failures.get(ip) ?? []), now]);
  }

  reset(ip: string): void {
    this.failures.delete(ip);
  }
}
