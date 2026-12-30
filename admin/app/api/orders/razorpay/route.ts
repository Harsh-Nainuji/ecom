import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/userAccess';
import { buildCorsHeaders } from '@/lib/http/cors';
import { Errors, toErrorResponse } from '@/lib/core/errors';
import { initiateRazorpayCheckout } from '@/lib/core/services/orderService';

export async function OPTIONS(request: Request) {
  return new NextResponse(null, { status: 204, headers: buildCorsHeaders(request, 'POST, OPTIONS') });
}

export async function POST(request: Request) {
  const cors = buildCorsHeaders(request, 'POST, OPTIONS');
  try {
    const user = await requireUser(request);
    const body = await request.json().catch(() => null);
    const addressId = String((body as any)?.addressId || (body as any)?.address_id || '').trim();
    if (!addressId) {
      throw Errors.badRequest('Shipping address is required');
    }

    const intent = await initiateRazorpayCheckout(user.id, user.email, addressId);
    return NextResponse.json(intent, { headers: cors });
  } catch (err) {
    return toErrorResponse(err, cors);
  }
}
