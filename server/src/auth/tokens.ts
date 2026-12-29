import { createHash, randomBytes, randomInt } from 'node:crypto';

// Personal API tokens: `crt_` and 40 base62 characters (~238 bits). They are
// random enough that a plain SHA-256 is a safe way to store them (no salt or
// slow hash needed, unlike a password), and lookups stay one indexed query.
export const TOKEN_PREFIX = 'crt_';
const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

function randomString(length: number, alphabet: string): string {
  let out = '';
  for (let i = 0; i < length; i++) out += alphabet[randomInt(alphabet.length)];
  return out;
}

export function newApiToken(): string {
  return TOKEN_PREFIX + randomString(40, BASE62);
}

export function looksLikeApiToken(value: string): boolean {
  return /^crt_[0-9A-Za-z]{40}$/.test(value);
}

export function hashSecret(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

// What lists show so a person recognises a token without seeing it.
export function displayPrefix(token: string): string {
  return token.slice(0, TOKEN_PREFIX.length + 6);
}

// `criteria login`: the secret the device polls with, and the short code a
// person types. The user code avoids vowels (no words) and look-alikes.
export function newDeviceCode(): string {
  return randomBytes(32).toString('base64url');
}

const USER_CODE_ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ';
export function newUserCode(): string {
  const raw = randomString(8, USER_CODE_ALPHABET);
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

// Accepts what a person may type: lower case, no dash, spaces.
export function normalizeUserCode(value: string): string | null {
  const raw = value.toUpperCase().replace(/[\s-]/g, '');
  if (raw.length !== 8) return null;
  for (const c of raw) if (!USER_CODE_ALPHABET.includes(c)) return null;
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}
