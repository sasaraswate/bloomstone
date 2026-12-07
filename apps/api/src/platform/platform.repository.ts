import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { DatabaseHandle } from '../db/client.js';
import { platformAdmins } from '../db/schema/index.js';
import { PLATFORM_DATABASE } from './tokens.js';

/** Super-admin lookups for the access guard and /me. Platform role. */
@Injectable()
export class PlatformRepository {
  constructor(@Inject(PLATFORM_DATABASE) private readonly handle: DatabaseHandle | null) {}

  get configured() {
    return Boolean(this.handle);
  }

  async isPlatformAdmin(userId: string): Promise<boolean> {
    if (!this.handle) return false;
    const [row] = await this.handle.db
      .select({ userId: platformAdmins.userId })
      .from(platformAdmins)
      .where(eq(platformAdmins.userId, userId))
      .limit(1);
    return Boolean(row);
  }
}
