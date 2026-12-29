import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { AuthService } from './auth.service.js';
import { setPrincipal } from './principal.js';

// Every /v1 endpoint: `Authorization: Bearer <token>`, a personal API token
// (crt_…) or the legacy shared INGEST_TOKEN. Sets the request's principal.
@Injectable()
export class ApiTokenGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const match = /^Bearer (.+)$/.exec(req.header('authorization') ?? '');
    const principal = match
      ? await this.auth.principalForToken(match[1].trim())
      : null;
    if (!principal) {
      throw new UnauthorizedException(
        'A valid API token is required: Authorization: Bearer <token> (criteria login)',
      );
    }
    setPrincipal(req, principal);
    return true;
  }
}
