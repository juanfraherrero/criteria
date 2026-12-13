import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { ENV, type Env } from '../env/env.js';
import { SESSION_COOKIE, sessionIsValid } from './auth.js';

export function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

// The viewer's API needs a signed, unexpired session cookie (from /ui/login).
@Injectable()
export class UiSessionGuard implements CanActivate {
  constructor(@Inject(ENV) private readonly env: Env) {}

  canActivate(context: ExecutionContext): boolean {
    const secret = this.env.UI_SESSION_SECRET;
    const req = context.switchToHttp().getRequest<Request>();
    if (!secret || !sessionIsValid(secret, readCookie(req, SESSION_COOKIE))) {
      throw new UnauthorizedException('Sign in at /ui');
    }
    return true;
  }
}
