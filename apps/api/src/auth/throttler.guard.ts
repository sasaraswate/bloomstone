import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { AccessRequest } from './access.js';

/**
 * General API rate limit. Signed-in users are limited per user (so people behind one office
 * IP do not share a bucket); anonymous requests per client IP. Runs after AccessGuard.
 */
@Injectable()
export class UserThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const r = req as unknown as AccessRequest;
    return r.access ? `user:${r.access.user.id}` : `ip:${r.ip ?? 'unknown'}`;
  }
}
