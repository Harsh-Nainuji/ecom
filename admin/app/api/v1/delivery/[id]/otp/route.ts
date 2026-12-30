import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/userAccess';
import { buildCorsHeaders } from '@/lib/http/cors';
import { Errors, toErrorResponse } from '@/lib/core/errors';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { generateDeliveryOtp } from '@/lib/core/otp';

export async function OPTIONS(request: Request) {
  return new NextResponse(null, { status: 204, headers: buildCorsHeaders(request, 'POST, OPTIONS') });
}

/**
 * Generates a CSPRNG salted-hash 6-digit OTP when marking an order out_for_delivery.
 * Driver NEVER receives the plaintext OTP; customer sees it in their OrderDetailScreen.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const cors = buildCorsHeaders(request, 'POST, OPTIONS');
  try {
    const user = await requireUser(request, {
      allowedRoles: ['delivery', 'seller'],
      requireApprovedDelivery: false,
    });
    const { id: orderId } = await context.params;
    const supabase = getSupabaseAdmin();

    const { data: order } = await supabase
      .from('orders')
      .select('id, seller_id, delivery_partner_id, order_status')
      .eq('id', orderId)
      .maybeSingle();

    if (!order) throw Errors.notFound('Order not found');
    const isAuthorized =
      (user.role === 'delivery' && order.delivery_partner_id === user.id && user.deliveryAccountStatus === 'approved') ||
      (user.role === 'seller' && order.seller_id === user.id);
    if (!isAuthorized) {
      throw Errors.forbidden('Not authorized to dispatch this order');
    }
    if (order.order_status === 'delivered' || order.order_status === 'cancelled') {
      throw Errors.conflict(`Cannot dispatch a ${order.order_status} order`);
    }

    const { plainOtp, otpHash, otpSalt, expiresAt } = generateDeliveryOtp();

    await supabase.from('delivery_otps').upsert(
      {
        order_id: orderId,
        otp_code: null, // Never store plaintext!
        otp_hash: otpHash,
        otp_salt: otpSalt,
        expires_at: expiresAt,
        used: false,
        attempt_count: 0,
        generated_at: new Date().toISOString(),
      },
      { onConflict: 'order_id' }
    );

    await supabase
      .from('orders')
      .update({
        order_status: 'out_for_delivery',
        delivery_status: 'out_for_delivery',
        updated_at: new Date().toISOString(),
      })
      .eq('id', orderId);

    // Note: In production, deliver `plainOtp` strictly via SMS/WhatsApp/Push to buyer ONLY.
    // Never return `plainOtp` in the API response to the delivery driver!
    void plainOtp;

    return NextResponse.json({ success: true, expiresAt }, { headers: cors });
  } catch (err) {
    return toErrorResponse(err, cors);
  }
}
