import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/userAccess';
import { buildCorsHeaders } from '@/lib/http/cors';
import { Errors, toErrorResponse } from '@/lib/core/errors';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { OTP_MAX_ATTEMPTS, verifyDeliveryOtpHash } from '@/lib/core/otp';

export async function OPTIONS(request: Request) {
  return new NextResponse(null, { status: 204, headers: buildCorsHeaders(request, 'POST, OPTIONS') });
}

/**
 * Server-side salted SHA-256 OTP verification.
 * - Enforces approved delivery partner assignment.
 * - Enforces max 5 failed attempts (prevents brute force).
 * - Enforces COD cash collection confirmation BEFORE completing COD delivery.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const cors = buildCorsHeaders(request, 'POST, OPTIONS');
  try {
    const user = await requireUser(request, {
      allowedRoles: ['delivery'],
      requireApprovedDelivery: true,
    });
    const { id: orderId } = await context.params;
    const body = await request.json().catch(() => null);
    const otpInput = String((body as any)?.otp || '').trim();

    if (!/^\d{6}$/.test(otpInput)) {
      throw Errors.badRequest('Please enter the 6-digit delivery OTP');
    }

    const supabase = getSupabaseAdmin();
    const { data: order } = await supabase
      .from('orders')
      .select('id, delivery_partner_id, order_status, payment_method, payment_status, payment_confirmed_at')
      .eq('id', orderId)
      .maybeSingle();

    if (!order) throw Errors.notFound('Order not found');
    if (order.delivery_partner_id !== user.id) {
      throw Errors.forbidden('This order is not assigned to you');
    }
    if (order.order_status !== 'out_for_delivery') {
      throw Errors.conflict('Order is not currently out for delivery');
    }
    if (order.payment_method === 'cod' && order.payment_status !== 'paid') {
      throw Errors.conflict('Please confirm COD cash collection before completing delivery');
    }

    const { data: otpRow } = await supabase
      .from('delivery_otps')
      .select('order_id, otp_hash, otp_salt, expires_at, used, attempt_count')
      .eq('order_id', orderId)
      .maybeSingle();

    if (!otpRow || otpRow.used) {
      throw Errors.conflict('OTP is missing or already used');
    }
    if (new Date(otpRow.expires_at).getTime() <= Date.now()) {
      throw Errors.conflict('OTP has expired. Request a fresh OTP dispatch.');
    }
    const attempts = Number(otpRow.attempt_count ?? 0);
    if (attempts >= OTP_MAX_ATTEMPTS) {
      throw Errors.forbidden('Maximum OTP attempts exceeded. Contact admin.');
    }

    const valid = Boolean(
      otpRow.otp_hash &&
      otpRow.otp_salt &&
      verifyDeliveryOtpHash(otpInput, otpRow.otp_hash, otpRow.otp_salt)
    );

    if (!valid) {
      const nextAttempts = attempts + 1;
      await supabase
        .from('delivery_otps')
        .update({ attempt_count: nextAttempts })
        .eq('order_id', orderId);
      throw Errors.badRequest(
        `Invalid OTP. ${Math.max(0, OTP_MAX_ATTEMPTS - nextAttempts)} attempt(s) remaining.`
      );
    }

    const now = new Date().toISOString();
    await supabase
      .from('delivery_otps')
      .update({ used: true, attempt_count: attempts + 1 })
      .eq('order_id', orderId);

    const { error: updErr } = await supabase
      .from('orders')
      .update({
        order_status: 'delivered',
        delivery_status: 'completed',
        updated_at: now,
      })
      .eq('id', orderId);

    if (updErr) throw new Error(updErr.message);

    return NextResponse.json({ success: true, deliveredAt: now }, { headers: cors });
  } catch (err) {
    return toErrorResponse(err, cors);
  }
}
