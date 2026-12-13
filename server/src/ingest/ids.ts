import { createHash } from 'node:crypto';

// Criteria's namespace for UUIDv5 IDs (RFC 9562 §5.5). Fixed forever: changing
// it would give every existing session a new ID.
const NAMESPACE = Buffer.from('6b1d7c1e3f2a4e5b9c0d8a7f6e5d4c3b', 'hex');

export function uuidV5(name: string): string {
  const hash = createHash('sha1')
    .update(NAMESPACE)
    .update(name, 'utf8')
    .digest();
  const b = hash.subarray(0, 16);
  b[6] = (b[6] & 0x0f) | 0x50; // version 5
  b[8] = (b[8] & 0x3f) | 0x80; // RFC variant
  const hex = b.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// A session's ID: the same agent session from the same installation is always
// the same row, whichever batch brings it first.
export function sessionId(
  installationId: string,
  agent: string,
  externalId: string,
): string {
  return uuidV5(`${installationId}\n${agent}\n${externalId}`);
}
