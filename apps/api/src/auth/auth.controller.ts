import { All, Controller, Inject, Req, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { toNodeHandler } from 'better-auth/node';
import type { Response } from 'express';
import { ApiError } from '../common/errors/api-error.js';
import type { AccessRequest } from './access.js';
import { AUTH } from './auth.tokens.js';
import { CLIENT_IP_HEADER, type Auth } from './auth.js';
import { Public } from './decorators.js';

/**
 * Hands /api/v1/auth/* to Better Auth (sign-up, sign-in, sign-out, session, password reset,
 * profile and password change). Better Auth applies its own, stricter rate limits here.
 */
@Public()
@SkipThrottle()
@Controller('auth')
export class AuthController {
  private readonly handler: ReturnType<typeof toNodeHandler> | null;

  constructor(@Inject(AUTH) auth: Auth | null) {
    this.handler = auth ? toNodeHandler(auth) : null;
  }

  @All('{*path}')
  async handle(@Req() req: AccessRequest, @Res() res: Response): Promise<void> {
    if (!this.handler)
      throw new ApiError('SERVICE_UNAVAILABLE', 'Authentication is not configured');
    // Express already resolved the client IP using TRUST_PROXY; never trust a client copy.
    req.headers[CLIENT_IP_HEADER] = req.ip ?? '';
    await this.handler(req, res);
  }
}
