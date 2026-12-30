import crypto from 'crypto';
import { getRazorpayConfig } from '@/lib/config/env';
import { Errors } from '@/lib/core/errors';
import type { IPaymentGateway, PaymentOrderResult, PaymentVerificationResult } from '@/lib/core/ports';

function timingSafeHexEqual(a: string, b: string): boolean {
  const cleanA = a.trim().toLowerCase();
  const cleanB = b.trim().toLowerCase();
  if (!cleanA || !cleanB || cleanA.length !== cleanB.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(cleanA, 'hex'), Buffer.from(cleanB, 'hex'));
  } catch {
    return false;
  }
}

/**
 * Production-hardened Razorpay Adapter.
 * - ZERO mock fallbacks when secrets are missing or API fails (always fails closed!).
 * - Receipt length guaranteed <= 40 characters (Razorpay hard limit).
 * - Constant-time HMAC-SHA256 verification for both checkout and webhooks.
 * - Server-side payment fetch verifies captured amount & currency before order confirmation.
 */
export class RazorpayAdapter implements IPaymentGateway {
  readonly id = 'razorpay' as const;

  get isOperational(): boolean {
    return getRazorpayConfig().isConfigured;
  }

  private getAuthHeader(): string {
    const cfg = getRazorpayConfig();
    if (!cfg.isConfigured) {
      throw Errors.unavailable('Razorpay payment gateway is not configured on the server');
    }
    return `Basic ${Buffer.from(`${cfg.keyId}:${cfg.keySecret}`).toString('base64')}`;
  }

  async createOrder(params: {
    amountPaise: number;
    currency: string;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<PaymentOrderResult> {
    const cfg = getRazorpayConfig();
    if (!cfg.isConfigured) {
      throw Errors.unavailable('Razorpay payment gateway credentials are missing');
    }
    if (!Number.isInteger(params.amountPaise) || params.amountPaise <= 0) {
      throw Errors.badRequest('Invalid payment amount');
    }

    // Razorpay enforces max 40 chars on receipt
    const safeReceipt = params.receipt.slice(0, 40);

    const res = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: this.getAuthHeader(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: params.amountPaise,
        currency: params.currency || 'INR',
        receipt: safeReceipt,
        notes: params.notes,
      }),
    });

    if (!res.ok) {
      console.error('[Razorpay] Order creation failed with status', res.status);
      throw Errors.badGateway('Unable to initiate Razorpay payment order. Please try again.');
    }

    const data = (await res.json()) as { id?: string; amount?: number; currency?: string };
    if (!data.id) {
      throw Errors.badGateway('Invalid response from Razorpay order API');
    }

    return {
      gatewayOrderId: data.id,
      amountPaise: Number(data.amount ?? params.amountPaise),
      currency: data.currency || 'INR',
      publicKeyId: cfg.keyId,
      isTestMode: cfg.isTestKey,
    };
  }

  verifySignature(params: { orderId: string; paymentId: string; signature: string }): boolean {
    const cfg = getRazorpayConfig();
    if (!cfg.keySecret) {
      throw Errors.unavailable('Razorpay secret key is not configured for signature verification');
    }
    if (!params.orderId || !params.paymentId || !params.signature) {
      return false;
    }

    const expected = crypto
      .createHmac('sha256', cfg.keySecret)
      .update(`${params.orderId}|${params.paymentId}`)
      .digest('hex');

    return timingSafeHexEqual(expected, params.signature);
  }

  async fetchPayment(paymentId: string): Promise<PaymentVerificationResult> {
    if (!paymentId || !/^pay_[A-Za-z0-9]+$/.test(paymentId)) {
      throw Errors.badRequest('Invalid Razorpay payment ID format');
    }

    const res = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
      method: 'GET',
      headers: {
        Authorization: this.getAuthHeader(),
      },
    });

    if (!res.ok) {
      console.error('[Razorpay] Payment verification fetch failed with status', res.status);
      throw Errors.badGateway('Unable to verify payment status with Razorpay');
    }

    const data = (await res.json()) as { status?: string; amount?: number; currency?: string };
    const status = data.status || 'unknown';
    return {
      verified: status === 'captured' || status === 'authorized',
      amountPaise: Number(data.amount ?? 0),
      currency: data.currency || 'INR',
      status,
    };
  }

  verifyWebhookSignature(rawBody: string, signatureHeader: string): boolean {
    const cfg = getRazorpayConfig();
    if (!cfg.webhookSecret) {
      throw Errors.unavailable('RAZORPAY_WEBHOOK_SECRET is not configured');
    }
    if (!signatureHeader) {
      return false;
    }

    const expected = crypto
      .createHmac('sha256', cfg.webhookSecret)
      .update(rawBody)
      .digest('hex');

    return timingSafeHexEqual(expected, signatureHeader);
  }

  async refundPayment(params: {
    paymentId: string;
    amountPaise?: number;
    notes?: Record<string, string>;
  }): Promise<{ refundId: string; status: string }> {
    const payload: Record<string, unknown> = {};
    if (params.amountPaise && params.amountPaise > 0) {
      payload.amount = Math.round(params.amountPaise);
    }
    if (params.notes) {
      payload.notes = params.notes;
    }

    const res = await fetch(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(params.paymentId)}/refund`,
      {
        method: 'POST',
        headers: {
          Authorization: this.getAuthHeader(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      }
    );

    if (!res.ok) {
      console.error('[Razorpay] Refund failed with status', res.status);
      throw Errors.badGateway('Razorpay refund request failed');
    }

    const data = (await res.json()) as { id?: string; status?: string };
    if (!data.id) {
      throw Errors.badGateway('Invalid response from Razorpay refund API');
    }
    return { refundId: data.id, status: data.status || 'pending' };
  }
}
