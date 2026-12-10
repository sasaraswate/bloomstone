import { All, Controller, Inject, Req, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { toNodeHandler } from 'better-auth/node';
import type { Response } from 'express';
import { ApiError } from '../common/errors/api-error.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { invitationTokenSchema } from '../tenancy/schemas.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import type { AccessRequest } from './access.js';
import { AUTH } from './auth.tokens.js';
import { CLIENT_IP_HEADER, type Auth } from './auth.js';
import { Public } from './decorators.js';

/** Header the sign-up form sends with the invitation token when SIGNUP_MODE=invite_only. */
export const INVITE_HEADER = 'x-bloomstone-invite';

/**
 * Hands /api/v1/auth/* to Better Auth (sign-up, sign-in, sign-out, session, password reset,
 * profile and password change). Better Auth applies its own, stricter rate limits here.
 */
@Public()
@SkipThrottle()
@Controller('auth')
export class AuthController {
  private readonly handler: ReturnType<typeof toNodeHandler> | null;

  constructor(
    @Inject(AUTH) auth: Auth | null,
    @Inject(ENV) private readonly env: Env,
    private readonly tenancy: TenancyService,
  ) {
    this.handler = auth ? toNodeHandler(auth) : null;
  }

  @All('{*path}')
  async handle(@Req() req: AccessRequest, @Res() res: Response): Promise<void> {
    if (!this.handler)
      throw new ApiError('SERVICE_UNAVAILABLE', 'Authentication is not configured');
    if (
      this.env.SIGNUP_MODE === 'invite_only' &&
      req.method === 'POST' &&
      /\/sign-up\/email\/?$/.test(req.path) &&
      !(await this.isInvitedSignUp(req))
    ) {
      // Better Auth's error shape, so the sign-up form shows the message.
      res.status(403).json({
        code: 'SIGNUP_INVITE_ONLY',
        message:
          'New accounts need an invitation. Ask your workspace owner to invite this email address, then use the link in the invitation.',
      });
      return;
    }
    // Express already resolved the client IP using TRUST_PROXY; never trust a client copy.
    req.headers[CLIENT_IP_HEADER] = req.ip ?? '';
    await this.handler(req, res);
  }

  /** True when the request carries an open invitation for the email being signed up. */
  private async isInvitedSignUp(req: AccessRequest): Promise<boolean> {
    const token = invitationTokenSchema.safeParse(req.headers[INVITE_HEADER]);
    const body = req.body as { email?: unknown } | undefined;
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!token.success || !email) return false;
    try {
      const invite = await this.tenancy.previewInvitation(token.data);
      return invite.state === 'open' && invite.email.toLowerCase() === email;
    } catch {
      return false;
    }
  }
}
