import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { getCronSecret } from '@/lib/config/env';
import { Errors, toErrorResponse } from '@/lib/core/errors';
import { getContainer } from '@/lib/core/container';

export async function POST(request: Request) {
  try {
    const secret = getCronSecret();
    if (!secret) {
      throw Errors.unavailable('CRON_SECRET is not configured');
    }
    const incoming = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const bufA = Buffer.from(incoming, 'utf8');
    const bufB = Buffer.from(secret, 'utf8');
    if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
      throw Errors.unauthorized('Invalid cron authorization');
    }

    const deletedReservations = await getContainer().inventory.cleanupExpiredHolds();
    return NextResponse.json({ success: true, deletedReservations });
  } catch (err) {
    return toErrorResponse(err);
  }
}
