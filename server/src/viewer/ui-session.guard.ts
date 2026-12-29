import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { AuthService } from '../auth/auth.service.js';
import { setPrincipal } from '../auth/principal.js';
import { ENV, type Env } from '../env/env.js';
import { readSession, SESSION_COOKIE } from './auth.js';

export function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

// The viewer's API needs a signed, unexpired session cookie (from /ui/login
// or GitHub), whose user is still a member of its organization.
@Injectable()
export class UiSessionGuard implements CanActivate {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly auth: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const secret = this.env.UI_SESSION_SECRET;
    const req = context.switchToHttp().getRequest<Request>();
    const session = secret
      ? readSession(secret, readCookie(req, SESSION_COOKIE))
      : null;
    const principal = session
      ? await this.auth.uiPrincipal(session.organizationId, session.userId)
      : null;
    if (!principal) throw new UnauthorizedException('Sign in at /ui');
    setPrincipal(req, principal);
    return true;
  }
}
