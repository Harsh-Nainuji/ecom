import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/userAccess';
import { buildCorsHeaders } from '@/lib/http/cors';
import { Errors, toErrorResponse } from '@/lib/core/errors';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';

export async function OPTIONS(request: Request) {
  return new NextResponse(null, { status: 204, headers: buildCorsHeaders(request, 'POST, OPTIONS') });
}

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
    const supabase = getSupabaseAdmin();

    const { data: order } = await supabase
      .from('orders')
      .select('id, delivery_partner_id, payment_method, payment_status, order_status')
      .eq('id', orderId)
      .maybeSingle();

    if (!order) throw Errors.notFound('Order not found');
    if (order.delivery_partner_id !== user.id) {
      throw Errors.forbidden('This order is not assigned to you');
    }
    if (order.payment_method !== 'cod') {
      throw Errors.badRequest('Cash collection applies only to COD orders');
    }
    if (order.order_status !== 'out_for_delivery') {
      throw Errors.conflict('Cash can only be confirmed when order is out for delivery');
    }
    if (order.payment_status === 'paid') {
      return NextResponse.json({ success: true, alreadyConfirmed: true }, { headers: cors });
    }

    const now = new Date().toISOString();
    const { error } = await supabase
      .from('orders')
      .update({
        payment_status: 'paid',
        payment_confirmed_at: now,
        payment_verified_at: now,
        cash_collected_by: user.id,
        updated_at: now,
      })
      .eq('id', orderId);

    if (error) throw new Error(error.message);
    return NextResponse.json({ success: true, confirmedAt: now }, { headers: cors });
  } catch (err) {
    return toErrorResponse(err, cors);
  }
}
