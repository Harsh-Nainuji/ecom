/**
 * Backend-Independent Provider Interfaces (Ports).
 * All domain services depend strictly on these interfaces so swapping Supabase for another
 * backend/database requires implementing new adapters under lib/core/adapters/<provider>/ only.
 */

import type { CommissionRule } from '@/lib/core/pricing';
import type { OrderStatus, PaymentMethod, PaymentStatus } from '@/lib/core/stateMachine';

export interface IAuthProvider {
  verifyToken(jwt: string): Promise<{ id: string; email: string } | null>;
  deleteUser(userId: string): Promise<void>;
  inviteUserByEmail(email: string, metadata?: Record<string, unknown>): Promise<{ id: string }>;
  listUserEmails(userIds: string[]): Promise<Map<string, string>>;
}

export interface IProductRepository {
  listActive(params: { limit: number; offset: number; categoryId?: string; query?: string }): Promise<unknown[]>;
  getById(id: string, includeInactive?: boolean): Promise<unknown | null>;
  listVariants(productId: string): Promise<unknown[]>;
  deleteOrArchive(productId: string, sellerId: string): Promise<{ mode: 'deleted' | 'archived' }>;
}

export interface IInventoryRepository {
  reserveStock(buyerId: string, variantId: string, quantity: number, ttlMinutes?: number): Promise<boolean>;
  adjustStock(variantId: string, delta: number, ownerSellerId: string): Promise<number>;
  getAvailableStock(variantId: string, excludeBuyerId?: string): Promise<number>;
  cleanupExpiredHolds(): Promise<number>;
}

export interface CreateOrderInput {
  buyerId: string;
  sellerId: string;
  shippingAddress: Record<string, unknown>;
  subtotal: number;
  commission: number;
  total: number;
  items: Array<{
    product_id: string;
    variant_id: string;
    quantity: number;
    unit_price: number;
    total_price: number;
  }>;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  orderStatus: OrderStatus;
  razorpayOrderId?: string | null;
  razorpayPaymentId?: string | null;
  utrNumber?: string | null;
  paymentConfirmedAt?: string | null;
}

export interface IOrderRepository {
  createAtomic(input: CreateOrderInput): Promise<string>;
  getById(orderId: string): Promise<Record<string, unknown> | null>;
  updateStatus(orderId: string, status: OrderStatus, extra?: Record<string, unknown>): Promise<void>;
}

export interface PaymentOrderResult {
  gatewayOrderId: string;
  amountPaise: number;
  currency: string;
  publicKeyId: string;
  isTestMode: boolean;
}

export interface PaymentVerificationResult {
  verified: boolean;
  amountPaise: number;
  currency: string;
  status: string;
}

export interface IPaymentGateway {
  readonly id: 'razorpay' | 'upi_qr' | 'phonepe' | 'paytm';
  readonly isOperational: boolean;
  createOrder(params: {
    amountPaise: number;
    currency: string;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<PaymentOrderResult>;
  verifySignature(params: {
    orderId: string;
    paymentId: string;
    signature: string;
  }): boolean;
  fetchPayment(paymentId: string): Promise<PaymentVerificationResult>;
  verifyWebhookSignature(rawBody: string, signatureHeader: string): boolean;
  refundPayment(params: {
    paymentId: string;
    amountPaise?: number;
    notes?: Record<string, string>;
  }): Promise<{ refundId: string; status: string }>;
}

export interface IStorageProvider {
  upload(bucket: string, path: string, bytes: Uint8Array, contentType: string): Promise<string>;
  remove(bucket: string, path: string): Promise<void>;
  getPublicUrl(bucket: string, path: string): string;
  createSignedUrl(bucket: string, path: string, expiresInSeconds?: number): Promise<string>;
  getUsageByBucket(): Promise<Array<{ bucketId: string; fileCount: number; totalBytes: number }>>;
}

export interface ISellerRepository {
  getCommissionRule(): Promise<CommissionRule>;
  getSellerStatus(sellerId: string): Promise<string | null>;
}

export interface IUserRepository {
  getProfile(userId: string): Promise<{ id: string; role: string; is_blocked: boolean; full_name: string | null } | null>;
  getAddressForBuyer(addressId: string, buyerId: string): Promise<Record<string, unknown> | null>;
}

export interface IDeliveryRepository {
  getAccountByProfile(profileId: string): Promise<{ id: string; account_status: string; is_blocked: boolean } | null>;
  assignPartner(orderId: string, partnerProfileId: string | null): Promise<void>;
}
