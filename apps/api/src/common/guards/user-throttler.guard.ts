import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { AppRequest } from '../types/auth-user';

/**
 * Rate limit per logged-in USER instead of per IP address.
 * In a hospital many people share one network (one public IP), so an IP limit would let one
 * busy user block everyone else. Use it only on routes behind JwtAuthGuard, where req.user is set.
 */
@Injectable()
export class UserThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const request = req as unknown as AppRequest;
    return request.user?.id ?? request.ip ?? 'unknown';
  }
}
