import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { ENV, type Env } from '../env/env.js';

const digest = (value: string) =>
  createHash('sha256').update(value, 'utf8').digest();

// One shared token for the POC (INGEST_TOKEN). Comparing SHA-256 digests in
// constant time tells a caller nothing about how close a guess was. Later: a
// token per installation (installations.write_token_hash).
@Injectable()
export class IngestTokenGuard implements CanActivate {
  private readonly expected: Buffer;

  constructor(@Inject(ENV) env: Env) {
    this.expected = digest(env.INGEST_TOKEN);
  }

  canActivate(context: ExecutionContext): boolean {
    const header =
      context.switchToHttp().getRequest<Request>().header('authorization') ??
      '';
    const match = /^Bearer (.+)$/.exec(header);
    if (!match || !timingSafeEqual(digest(match[1]), this.expected)) {
      throw new UnauthorizedException(
        'A valid ingest token is required: Authorization: Bearer <token>',
      );
    }
    return true;
  }
}
