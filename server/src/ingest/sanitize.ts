// Postgres can't store U+0000 in jsonb (text or keys): one such character in
// a tool output made the whole batch fail. Replace it with U+FFFD, the
// replacement character, everywhere in a payload; everything else is kept.
const NUL = String.fromCharCode(0);
const REPLACEMENT = String.fromCharCode(0xfffd);

export function withoutNul(value: unknown): unknown {
  if (typeof value === 'string')
    return value.includes(NUL) ? value.replaceAll(NUL, REPLACEMENT) : value;
  if (Array.isArray(value)) return value.map(withoutNul);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value))
      out[withoutNul(k) as string] = withoutNul(v);
    return out;
  }
  return value;
}
