import {
  createParamDecorator,
  type ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import type { Role } from './rules.js';

// Who is calling, set by ApiTokenGuard (bearer token) or UiSessionGuard (the
// viewer's cookie). Every query a request makes is scoped to organizationId.
export interface Principal {
  organizationId: string;
  organizationSlug: string;
  userId: string | null; // null: the legacy INGEST_TOKEN or the master password
  login: string | null;
  role: Role;
  via: 'token' | 'legacy-token' | 'ui';
  // Signed in with the master password: may open any organization.
  superadmin: boolean;
  tokenId?: string;
}

export const DEFAULT_ORGANIZATION = '00000000-0000-0000-0000-000000000000';

type WithPrincipal = Request & { principal?: Principal };

export function setPrincipal(req: Request, p: Principal): void {
  (req as WithPrincipal).principal = p;
}

export function principalOf(req: Request): Principal {
  const p = (req as WithPrincipal).principal;
  if (!p) throw new UnauthorizedException();
  return p;
}

export const CurrentPrincipal = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): Principal =>
    principalOf(ctx.switchToHttp().getRequest<Request>()),
);
