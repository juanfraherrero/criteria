import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { ApiTokenGuard } from './api-token.guard.js';
import {
  type DevicePollRequest,
  devicePollSchema,
  type DeviceStart,
  deviceStartSchema,
} from './auth.schemas.js';
import { AuthService } from './auth.service.js';
import { CurrentPrincipal, type Principal } from './principal.js';
import { publicBase } from './public-url.js';
import { RateLimiter } from './rate-limit.js';

const starts = new RateLimiter(10, 60 * 1000);
const polls = new RateLimiter(60, 60 * 1000);

@Controller('v1')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  // Who this token is: `criteria install` and `criteria status` show it.
  @Get('me')
  @UseGuards(ApiTokenGuard)
  me(@CurrentPrincipal() p: Principal) {
    return {
      organization: { id: p.organizationId, slug: p.organizationSlug },
      user: p.login ? { login: p.login } : null,
      role: p.role,
      legacyToken: p.via === 'legacy-token',
    };
  }

  // `criteria login`, step 1: a code for the person to approve in a browser.
  @Post('auth/device')
  @HttpCode(200)
  start(
    @Body({ schema: deviceStartSchema }) b: DeviceStart,
    @Req() req: Request,
  ) {
    if (!starts.allow(req.ip ?? 'unknown'))
      throw new HttpException(
        'Too many login attempts',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    return this.auth.startDevice(
      b.clientName,
      publicBase(this.auth.publicUrl, req),
    );
  }

  // Step 2, polled: pending until approved, then the new token, once.
  @Post('auth/device/token')
  @HttpCode(200)
  poll(
    @Body({ schema: devicePollSchema }) b: DevicePollRequest,
    @Req() req: Request,
  ) {
    if (!polls.allow(req.ip ?? 'unknown'))
      throw new HttpException('Polling too fast', HttpStatus.TOO_MANY_REQUESTS);
    return this.auth.pollDevice(b.deviceCode);
  }
}
