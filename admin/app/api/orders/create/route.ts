import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/userAccess';
import { buildCorsHeaders } from '@/lib/http/cors';
import { Errors, toErrorResponse } from '@/lib/core/errors';
import { confirmAndCreateOrders } from '@/lib/core/services/orderService';

export async function OPTIONS(request: Request) {
  return new NextResponse(null, { status: 204, headers: buildCorsHeaders(request, 'POST, OPTIONS') });
}

export async function POST(request: Request) {
  const cors = buildCorsHeaders(request, 'POST, OPTIONS');
  try {
    const user = await requireUser(request);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      throw Errors.badRequest('Invalid JSON body');
    }

    const addressId = String((body as any).addressId || (body as any).address_id || '').trim();
    const paymentMethod = String((body as any).paymentMethod || 'online') as 'online' | 'upi_qr' | 'cod';
    if (!addressId) {
      throw Errors.badRequest('Shipping address is required');
    }
    if (!['online', 'upi_qr', 'cod'].includes(paymentMethod)) {
      throw Errors.badRequest('Unsupported payment method');
    }

    const result = await confirmAndCreateOrders({
      buyerId: user.id, // Derived strictly from verified JWT — NEVER body.buyerId!
      addressId,
      paymentMethod,
      razorpayOrderId: (body as any).razorpay_order_id,
      razorpayPaymentId: (body as any).razorpay_payment_id,
      razorpaySignature: (body as any).razorpay_signature,
      utrNumber: (body as any).utr_number,
    });

    return NextResponse.json(result, { headers: cors });
  } catch (err) {
    return toErrorResponse(err, cors);
  }
}
