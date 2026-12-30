/**
 * Authoritative Order, Payment, and Delivery State Machine.
 * Prevents illegal status jumps, premature payment marking, webhook regressions, and OTP bypasses.
 */

export type OrderStatus =
  | 'pending'
  | 'paid'
  | 'packed'
  | 'shipped'
  | 'out_for_delivery'
  | 'delivered'
  | 'cancelled';

export type PaymentStatus = 'pending' | 'authorized' | 'paid' | 'failed' | 'refunded';
export type PaymentMethod = 'cod' | 'online' | 'upi_qr';
export type ActorRole = 'buyer' | 'seller' | 'delivery' | 'admin' | 'webhook';

const ALLOWED_ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  pending: ['paid', 'packed', 'cancelled'],
  paid: ['packed', 'shipped', 'cancelled'],
  packed: ['shipped', 'out_for_delivery', 'cancelled'],
  shipped: ['out_for_delivery', 'delivered', 'cancelled'],
  out_for_delivery: ['delivered', 'shipped', 'cancelled'],
  delivered: [],
  cancelled: [],
};

const ROLE_ALLOWED_TARGETS: Record<ActorRole, OrderStatus[]> = {
  buyer: ['cancelled'],
  seller: ['packed', 'shipped', 'out_for_delivery'], // NEVER 'paid' or 'delivered'!
  delivery: ['shipped', 'out_for_delivery'], // 'delivered' only via verified OTP endpoint!
  admin: ['pending', 'paid', 'packed', 'shipped', 'out_for_delivery', 'delivered', 'cancelled'],
  webhook: ['paid'], // Never regress!
};

export function canTransitionOrderStatus(
  from: OrderStatus,
  to: OrderStatus,
  actor: ActorRole,
  paymentMethod?: PaymentMethod
): { allowed: boolean; reason?: string } {
  if (from === to) {
    return { allowed: true };
  }

  // Webhook can ONLY move pending -> paid; NEVER regress packed/shipped/delivered/cancelled!
  if (actor === 'webhook') {
    if (from === 'pending' && to === 'paid') return { allowed: true };
    return { allowed: false, reason: `Webhook cannot transition order from ${from} to ${to}` };
  }

  // Buyer can only cancel before shipment
  if (actor === 'buyer') {
    if (to !== 'cancelled') return { allowed: false, reason: 'Buyers can only cancel orders' };
    if (from === 'pending' || from === 'paid') return { allowed: true };
    return { allowed: false, reason: 'Order cannot be cancelled after packing/dispatch' };
  }

  // Seller cannot mark pending online/UPI orders as paid or bypass delivery OTP
  if (actor === 'seller') {
    if (to === 'paid') {
      return { allowed: false, reason: 'Sellers cannot mark orders as paid' };
    }
    if (to === 'delivered') {
      return { allowed: false, reason: 'Orders must be completed via delivery verification' };
    }
    if (from === 'pending' && to === 'packed' && paymentMethod !== 'cod') {
      return { allowed: false, reason: 'Cannot pack an unpaid online/UPI order' };
    }
  }

  if (!ROLE_ALLOWED_TARGETS[actor].includes(to)) {
    return { allowed: false, reason: `Role "${actor}" cannot transition orders to "${to}"` };
  }

  if (!ALLOWED_ORDER_TRANSITIONS[from].includes(to)) {
    return { allowed: false, reason: `Invalid order transition: ${from} -> ${to}` };
  }

  return { allowed: true };
}

/**
 * Resolves the new order_status when payment is confirmed without regressing fulfillment progress.
 */
export function resolveOrderStatusAfterPaymentConfirmation(current: OrderStatus): OrderStatus {
  if (current === 'pending') return 'paid';
  return current; // Preserve packed, shipped, out_for_delivery, delivered, cancelled
}

/**
 * Determines whether seller payout should exist for an order state.
 */
export function shouldCreateSellerPayout(paymentStatus: PaymentStatus, orderStatus: OrderStatus): boolean {
  return paymentStatus === 'paid' && orderStatus !== 'cancelled';
}
