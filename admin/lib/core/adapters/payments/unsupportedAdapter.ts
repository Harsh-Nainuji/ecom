import { Errors } from '@/lib/core/errors';
import type { IPaymentGateway, PaymentOrderResult, PaymentVerificationResult } from '@/lib/core/ports';

/**
 * Placeholder adapter for gateways configured in UI but NOT YET IMPLEMENTED (PhonePe, Paytm).
 * Explicitly fails closed — NEVER silently falls back to Razorpay!
 */
export class UnsupportedGatewayAdapter implements IPaymentGateway {
  readonly id: 'phonepe' | 'paytm';
  readonly isOperational = false;

  constructor(id: 'phonepe' | 'paytm') {
    this.id = id;
  }

  private fail(): never {
    const label = this.id === 'phonepe' ? 'PhonePe for Business' : 'Paytm for Business';
    throw Errors.unavailable(`${label} integration is not yet implemented. Switch gateway mode to Razorpay or Direct UPI QR.`);
  }

  async createOrder(): Promise<PaymentOrderResult> {
    this.fail();
  }
  verifySignature(): boolean {
    return false;
  }
  async fetchPayment(): Promise<PaymentVerificationResult> {
    this.fail();
  }
  verifyWebhookSignature(): boolean {
    return false;
  }
  async refundPayment(): Promise<{ refundId: string; status: string }> {
    this.fail();
  }
}
