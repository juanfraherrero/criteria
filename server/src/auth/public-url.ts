import type { Request } from 'express';

// Where people reach this server: PUBLIC_URL when set (it should be, behind a
// proxy), else what the request says.
export function publicBase(
  publicUrl: string | undefined,
  req: Request,
): string {
  if (publicUrl) return publicUrl.replace(/\/+$/, '');
  return `${req.protocol}://${req.get('host') ?? 'localhost'}`;
}
