import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { RazorpayAdapter } from '@/lib/core/adapters/payments/razorpayAdapter';
import { Errors, toErrorResponse } from '@/lib/core/errors';
import { confirmOrderPaymentSafely } from '@/lib/core/services/orderService';

/**
 * Production-hardened Razorpay Webhook Handler.
 * - Fail-closed HMAC-SHA256 verification using RAZORPAY_WEBHOOK_SECRET only (timingSafeEqual).
 * - Atomic event claim (INSERT ON CONFLICT DO NOTHING) BEFORE mutations (zero race condition).
 * - Never regresses fulfilled/cancelled orders back to 'paid'.
 * - Handles payment.captured, payment.failed, refund.processed.
 */
export async function POST(request: Request) {
  try {
    const rawBody = await request.text();
    const signature = request.headers.get('x-razorpay-signature') || '';
    if (!signature) {
      throw Errors.unauthorized('Missing webhook signature header');
    }

    const rzp = new RazorpayAdapter();
    const valid = rzp.verifyWebhookSignature(rawBody, signature);
    if (!valid) {
      throw Errors.unauthorized('Invalid webhook signature');
    }

    let payload: any;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      throw Errors.badRequest('Malformed webhook JSON payload');
    }

    const eventType = String(payload?.event || '');
    const headerEventId = request.headers.get('x-razorpay-event-id') || '';
    const entityId = String(
      payload?.payload?.payment?.entity?.id ||
      payload?.payload?.refund?.entity?.id ||
      payload?.payload?.order?.entity?.id ||
      ''
    );
    const eventId = headerEventId || (eventType && entityId ? `${eventType}:${entityId}` : '');
    if (!eventId || !eventType) {
      throw Errors.badRequest('Webhook missing deterministic event identifier');
    }

    const supabase = getSupabaseAdmin();

    // Atomic idempotency claim BEFORE processing any mutations
    const { data: claimed, error: claimErr } = await supabase
      .from('webhook_events')
      .insert({ event_id: eventId, event_type: eventType, payload })
      .select('id')
      .maybeSingle();

    if (claimErr) {
      if (claimErr.code === '23505') {
        return NextResponse.json({ status: 'already_processed' });
      }
      console.error('[Webhook] Failed to claim event:', claimErr.message);
      throw Errors.internal('Webhook processing failed');
    }
    if (!claimed) {
      return NextResponse.json({ status: 'already_processed' });
    }

    if (eventType === 'payment.captured') {
      const paymentEntity = payload?.payload?.payment?.entity;
      const razorpayOrderId = String(paymentEntity?.order_id || '');
      const razorpayPaymentId = String(paymentEntity?.id || '');
      const capturedAmountPaise = Number(paymentEntity?.amount ?? 0);

      if (razorpayOrderId) {
        await supabase
          .from('payment_attempts')
          .update({
            gateway_payment_id: razorpayPaymentId || null,
            status: 'captured',
            updated_at: new Date().toISOString(),
          })
          .eq('gateway_order_id', razorpayOrderId);

        const { data: matchedOrders } = await supabase
          .from('orders')
          .select('id, order_status, payment_status, total_amount')
          .eq('razorpay_order_id', razorpayOrderId);

        if (matchedOrders && matchedOrders.length > 0) {
          const sumOrdersPaise = matchedOrders.reduce(
            (acc, o) => acc + Math.round(Number(o.total_amount ?? 0) * 100),
            0
          );
          if (capturedAmountPaise > 0 && sumOrdersPaise > 0 && capturedAmountPaise === sumOrdersPaise) {
            for (const o of matchedOrders) {
              if (o.order_status !== 'cancelled' && o.payment_status !== 'paid') {
                await confirmOrderPaymentSafely(o.id, {
                  razorpay_payment_id: razorpayPaymentId || undefined,
                });
              }
            }
          } else {
            console.warn('[Webhook] Amount mismatch on razorpay_order_id', razorpayOrderId);
          }
        }
      }
    } else if (eventType === 'payment.failed') {
      const paymentEntity = payload?.payload?.payment?.entity;
      const razorpayOrderId = String(paymentEntity?.order_id || '');
      const reason = String(paymentEntity?.error_description || 'Payment failed');

      if (razorpayOrderId) {
        await supabase
          .from('payment_attempts')
          .update({ status: 'failed', failure_reason: reason, updated_at: new Date().toISOString() })
          .eq('gateway_order_id', razorpayOrderId);

        await supabase
          .from('orders')
          .update({ payment_status: 'failed', updated_at: new Date().toISOString() })
          .eq('razorpay_order_id', razorpayOrderId)
          .eq('payment_status', 'pending');
      }
    } else if (eventType === 'refund.processed') {
      const refundEntity = payload?.payload?.refund?.entity;
      const paymentId = String(refundEntity?.payment_id || '');
      const refundId = String(refundEntity?.id || '');
      if (paymentId) {
        await supabase
          .from('orders')
          .update({
            payment_status: 'refunded',
            refund_status: 'processed',
            razorpay_refund_id: refundId || undefined,
            updated_at: new Date().toISOString(),
          })
          .eq('razorpay_payment_id', paymentId);
      }
    }

    return NextResponse.json({ status: 'processed', event_id: eventId });
  } catch (err) {
    return toErrorResponse(err);
  }
}
