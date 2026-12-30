import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { getContainer, getPaymentGateway } from '@/lib/core/container';
import { normalizeSingle } from '@/lib/core/adapters/supabase';
import {
  calculateCommission,
  getVariantUnitPrice,
  isValidUtr,
  normalizeUtr,
  roundMoney,
} from '@/lib/core/pricing';
import { Errors } from '@/lib/core/errors';
import { resolveOrderStatusAfterPaymentConfirmation } from '@/lib/core/stateMachine';
import type { OrderStatus } from '@/lib/core/stateMachine';
import { RazorpayAdapter } from '@/lib/core/adapters/payments/razorpayAdapter';

export interface PreparedCartItem {
  product_id: string;
  variant_id: string;
  seller_id: string;
  product_name: string;
  quantity: number;
  unit_price: number;
  total_price: number;
}

export async function getActiveGatewayConfig() {
  const supabase = getSupabaseAdmin();
  const { data } = await supabase
    .from('system_settings')
    .select('active_gateway_mode, admin_upi_id, admin_upi_name, admin_qr_image_url, razorpay_live_key_id')
    .eq('id', 1)
    .maybeSingle();

  const rawMode = (data?.active_gateway_mode || 'razorpay') as 'razorpay' | 'phonepe' | 'paytm' | 'upi_qr';
  const rzp = new RazorpayAdapter();
  const isGatewaySupported = rawMode === 'upi_qr' || rawMode === 'razorpay';

  return {
    activeGatewayMode: rawMode,
    isGatewayOperational:
      rawMode === 'upi_qr'
        ? Boolean(data?.admin_upi_id && data.admin_upi_id.trim().length >= 5)
        : rawMode === 'razorpay'
        ? rzp.isOperational
        : false,
    isGatewaySupported,
    adminUpiId: (data?.admin_upi_id || '').trim(),
    adminUpiName: (data?.admin_upi_name || 'FabZone').trim(),
    adminQrImageUrl: (data?.admin_qr_image_url || '').trim(),
    razorpayKeyId: process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || data?.razorpay_live_key_id || '',
  };
}

/**
 * Loads buyer's cart from DB, checks product active status, seller approval, variant pricing,
 * and effective available stock (minus OTHER buyers' active 15-min reservations).
 * Never trusts any price/amount sent by the client!
 */
export async function loadAndValidateBuyerCart(buyerId: string): Promise<{
  items: PreparedCartItem[];
  sellerGroups: Map<string, PreparedCartItem[]>;
  subtotal: number;
}> {
  const supabase = getSupabaseAdmin();
  const { inventory } = getContainer();

  const { data: cartRows, error } = await supabase
    .from('cart_items')
    .select('id, quantity, variant_id, product_variant:product_variants(id, stock, price_override, product:products(id, name, price, status, seller_id))')
    .eq('buyer_id', buyerId);

  if (error) {
    console.error('[OrderService] Cart load failed:', error.message);
    throw Errors.internal('Unable to load cart');
  }
  if (!cartRows || cartRows.length === 0) {
    throw Errors.badRequest('Your cart is empty');
  }

  const items: PreparedCartItem[] = [];
  const sellerGroups = new Map<string, PreparedCartItem[]>();
  let subtotal = 0;

  for (const row of cartRows) {
    const variant = normalizeSingle(row.product_variant as any);
    const product = normalizeSingle(variant?.product as any);
    if (!variant || !product) {
      throw Errors.badRequest('One or more items in your cart are no longer available');
    }
    if (product.status !== 'active') {
      throw Errors.badRequest(`"${product.name}" is currently unavailable`);
    }
    const qty = Math.floor(Number(row.quantity ?? 0));
    if (qty <= 0) {
      throw Errors.badRequest(`Invalid quantity for "${product.name}"`);
    }

    const available = await inventory.getAvailableStock(variant.id, buyerId);
    if (available < qty) {
      throw Errors.conflict(
        available <= 0
          ? `"${product.name}" is out of stock`
          : `Only ${available} left in stock for "${product.name}"`
      );
    }

    const unitPrice = getVariantUnitPrice(variant.price_override, product.price);
    if (unitPrice <= 0) {
      throw Errors.badRequest(`Invalid pricing for "${product.name}"`);
    }

    const lineTotal = roundMoney(unitPrice * qty);
    subtotal = roundMoney(subtotal + lineTotal);

    const prepared: PreparedCartItem = {
      product_id: product.id,
      variant_id: variant.id,
      seller_id: product.seller_id,
      product_name: product.name,
      quantity: qty,
      unit_price: unitPrice,
      total_price: lineTotal,
    };

    items.push(prepared);
    const existing = sellerGroups.get(product.seller_id) ?? [];
    existing.push(prepared);
    sellerGroups.set(product.seller_id, existing);
  }

  return { items, sellerGroups, subtotal };
}

/**
 * Step 1 of online checkout: reserves stock atomically, creates Razorpay order,
 * and persists a recoverable `payment_attempts` row BEFORE returning to the client.
 */
export async function initiateRazorpayCheckout(buyerId: string, buyerEmail: string, addressId: string) {
  const { users, inventory } = getContainer();
  const address = await users.getAddressForBuyer(addressId, buyerId);
  if (!address) {
    throw Errors.notFound('Selected shipping address was not found');
  }

  const gatewayConfig = await getActiveGatewayConfig();
  if (gatewayConfig.activeGatewayMode === 'phonepe' || gatewayConfig.activeGatewayMode === 'paytm') {
    throw Errors.unavailable(
      `${gatewayConfig.activeGatewayMode === 'phonepe' ? 'PhonePe' : 'Paytm'} is not yet integrated. Contact admin to switch to Razorpay or Direct UPI QR.`
    );
  }
  if (gatewayConfig.activeGatewayMode !== 'razorpay') {
    throw Errors.conflict('Online card/Razorpay checkout is currently disabled. Please use the active payment method.');
  }

  const gateway = getPaymentGateway('razorpay');
  const { items, subtotal } = await loadAndValidateBuyerCart(buyerId);
  const amountPaise = Math.round(subtotal * 100);

  // Atomically reserve every variant (releases buyer's prior hold on retry)
  for (const item of items) {
    const reserved = await inventory.reserveStock(buyerId, item.variant_id, item.quantity, 15);
    if (!reserved) {
      throw Errors.conflict(`"${item.product_name}" is currently reserved by another buyer or out of stock.`);
    }
  }

  // Receipt strictly <= 40 characters for Razorpay API
  const shortBuyer = buyerId.replace(/-/g, '').slice(0, 12);
  const receipt = `fz_${shortBuyer}_${Date.now()}`.slice(0, 40);

  const created = await gateway.createOrder({
    amountPaise,
    currency: 'INR',
    receipt,
    notes: {
      buyer_id: buyerId,
      address_id: addressId,
    },
  });

  // Record payment attempt so even if confirm() drops offline, webhook or retry can recover!
  const supabase = getSupabaseAdmin();
  await supabase.from('payment_attempts').insert({
    buyer_id: buyerId,
    address_id: addressId,
    gateway: 'razorpay',
    gateway_order_id: created.gatewayOrderId,
    amount_paise: created.amountPaise,
    currency: created.currency,
    status: 'created',
    cart_snapshot: items,
  });

  return {
    order_id: created.gatewayOrderId,
    amount: created.amountPaise,
    currency: created.currency,
    key_id: created.publicKeyId,
    is_test_mode: created.isTestMode,
    prefill: {
      name: String(address.recipient_name || ''),
      email: buyerEmail,
      contact: String(address.phone || ''),
    },
  };
}

/**
 * Step 2 of checkout: creates isolated per-seller orders atomically for `online`, `upi_qr`, or `cod`.
 * Enforces:
 * - JWT buyerId & address ownership
 * - Fail-closed HMAC + Razorpay API amount/currency/status verification for `online`
 * - Strict 12-char alphanumeric UTR uniqueness for `upi_qr`
 * - Pending payment & pending order status for `cod` and `upi_qr`
 * - Single atomic stock deduction (zero manual second decrement!)
 */
export async function confirmAndCreateOrders(params: {
  buyerId: string;
  addressId: string;
  paymentMethod: 'online' | 'upi_qr' | 'cod';
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  razorpaySignature?: string;
  utrNumber?: string;
}) {
  const supabase = getSupabaseAdmin();
  const { users, sellers, orders } = getContainer();

  const address = await users.getAddressForBuyer(params.addressId, params.buyerId);
  if (!address) {
    throw Errors.notFound('Selected shipping address was not found');
  }

  let normalizedUtr: string | null = null;
  let verifiedPaymentTime: string | null = null;

  // Check idempotency if a Razorpay payment was ALREADY processed (e.g., retry or webhook beat client)
  if (params.paymentMethod === 'online') {
    if (!params.razorpayOrderId || !params.razorpayPaymentId || !params.razorpaySignature) {
      throw Errors.badRequest('Missing required Razorpay verification fields');
    }

    const rzp = new RazorpayAdapter();
    const sigOk = rzp.verifySignature({
      orderId: params.razorpayOrderId,
      paymentId: params.razorpayPaymentId,
      signature: params.razorpaySignature,
    });
    if (!sigOk) {
      throw Errors.unauthorized('Invalid Razorpay payment signature');
    }

    const { data: existingOrders } = await supabase
      .from('orders')
      .select('id')
      .eq('razorpay_payment_id', params.razorpayPaymentId)
      .eq('buyer_id', params.buyerId);

    if (existingOrders && existingOrders.length > 0) {
      return {
        order_id: existingOrders[0].id,
        order_ids: existingOrders.map((o) => o.id),
        deduplicated: true,
      };
    }
  } else if (params.paymentMethod === 'upi_qr') {
    const gatewayConfig = await getActiveGatewayConfig();
    if (gatewayConfig.activeGatewayMode !== 'upi_qr') {
      throw Errors.conflict('Direct UPI QR payment is not currently active');
    }
    if (!isValidUtr(params.utrNumber)) {
      throw Errors.badRequest('Please enter a valid 12-character UPI / UTR reference number');
    }
    normalizedUtr = normalizeUtr(params.utrNumber!);

    // Check duplicate UTR upfront for friendly message
    const { data: dupUtr } = await supabase
      .from('orders')
      .select('id')
      .eq('utr_number', normalizedUtr)
      .maybeSingle();
    if (dupUtr) {
      throw Errors.conflict('This UTR reference number has already been submitted for another order');
    }
  }

  const { sellerGroups, subtotal: serverSubtotal } = await loadAndValidateBuyerCart(params.buyerId);

  // Authoritative Razorpay server-side amount/currency/capture verification
  if (params.paymentMethod === 'online' && params.razorpayPaymentId && params.razorpayOrderId) {
    const rzp = new RazorpayAdapter();
    const remotePayment = await rzp.fetchPayment(params.razorpayPaymentId);
    const expectedPaise = Math.round(serverSubtotal * 100);

    if (!remotePayment.verified) {
      throw Errors.badRequest(`Payment is not confirmed by Razorpay (status: ${remotePayment.status})`);
    }
    if (remotePayment.currency !== 'INR' || remotePayment.amountPaise !== expectedPaise) {
      throw Errors.conflict('Paid amount does not match your cart total. Order was not created; please contact support.');
    }

    verifiedPaymentTime = new Date().toISOString();
  }

  const commRule = await sellers.getCommissionRule();
  const createdOrderIds: string[] = [];

  // Create one atomic order per seller group (no duplicate stock deduction!)
  for (const [sellerId, groupItems] of sellerGroups.entries()) {
    const { subtotal, commission } = calculateCommission(
      groupItems.map((i) => ({ unitPrice: i.unit_price, quantity: i.quantity })),
      commRule
    );

    const paymentStatus = params.paymentMethod === 'online' ? 'paid' : 'pending';
    const orderStatus: OrderStatus = params.paymentMethod === 'online' ? 'paid' : 'pending';

    const orderId = await orders.createAtomic({
      buyerId: params.buyerId,
      sellerId,
      shippingAddress: address,
      subtotal,
      commission,
      total: subtotal, // Commission is deducted from seller payout, NOT added on top of buyer price
      items: groupItems.map((i) => ({
        product_id: i.product_id,
        variant_id: i.variant_id,
        quantity: i.quantity,
        unit_price: i.unit_price,
        total_price: i.total_price,
      })),
      paymentMethod: params.paymentMethod,
      paymentStatus,
      orderStatus,
      razorpayOrderId: params.paymentMethod === 'online' ? params.razorpayOrderId : null,
      razorpayPaymentId: params.paymentMethod === 'online' ? params.razorpayPaymentId : null,
      utrNumber: normalizedUtr,
      paymentConfirmedAt: verifiedPaymentTime,
    });

    createdOrderIds.push(orderId);
  }

  // Update payment_attempts tracking record for online payments
  if (params.paymentMethod === 'online' && params.razorpayOrderId) {
    await supabase
      .from('payment_attempts')
      .update({
        gateway_payment_id: params.razorpayPaymentId ?? null,
        status: 'verified',
        order_ids: createdOrderIds,
        updated_at: new Date().toISOString(),
      })
      .eq('gateway_order_id', params.razorpayOrderId);
  }

  return {
    order_id: createdOrderIds[0] ?? null,
    order_ids: createdOrderIds,
    deduplicated: false,
  };
}

/**
 * Marks a pending order's payment confirmed without regressing fulfillment status.
 */
export async function confirmOrderPaymentSafely(orderId: string, extra?: Record<string, unknown>) {
  const supabase = getSupabaseAdmin();
  const { data: order } = await supabase
    .from('orders')
    .select('id, order_status, payment_status')
    .eq('id', orderId)
    .maybeSingle();

  if (!order) throw Errors.notFound('Order not found');
  if (order.order_status === 'cancelled') {
    throw Errors.conflict('Cannot mark a cancelled order as paid');
  }
  if (order.payment_status === 'paid') {
    return order;
  }

  const nextStatus = resolveOrderStatusAfterPaymentConfirmation(order.order_status as OrderStatus);
  const now = new Date().toISOString();
  const { error } = await supabase
    .from('orders')
    .update({
      payment_status: 'paid',
      order_status: nextStatus,
      payment_confirmed_at: now,
      payment_verified_at: now,
      updated_at: now,
      ...(extra ?? {}),
    })
    .eq('id', orderId);

  if (error) throw new Error(error.message);
  return { ...order, payment_status: 'paid', order_status: nextStatus };
}

/**
 * Processes an admin refund on a paid online order via Razorpay API.
 */
export async function refundPaidOrder(orderId: string, reason?: string) {
  const supabase = getSupabaseAdmin();
  const { data: order } = await supabase
    .from('orders')
    .select('id, payment_method, payment_status, order_status, razorpay_payment_id, total_amount')
    .eq('id', orderId)
    .maybeSingle();

  if (!order) throw Errors.notFound('Order not found');
  if (order.payment_status !== 'paid') {
    throw Errors.badRequest('Only paid orders can be refunded');
  }

  let refundId: string | null = null;
  let refundStatus: 'pending' | 'processed' = 'pending';

  if (order.payment_method === 'online' && order.razorpay_payment_id) {
    const rzp = new RazorpayAdapter();
    const res = await rzp.refundPayment({
      paymentId: order.razorpay_payment_id,
      amountPaise: Math.round(Number(order.total_amount) * 100),
      notes: { order_id: orderId, reason: reason || 'Order refund' },
    });
    refundId = res.refundId;
    refundStatus = res.status === 'processed' ? 'processed' : 'pending';
  }

  const now = new Date().toISOString();
  const { error } = await supabase
    .from('orders')
    .update({
      payment_status: 'refunded',
      order_status: 'cancelled',
      cancelled_at: now,
      cancelled_reason: reason || 'Refunded by admin',
      razorpay_refund_id: refundId,
      refund_status: refundStatus,
      refund_amount: Number(order.total_amount),
      updated_at: now,
    })
    .eq('id', orderId);

  if (error) throw new Error(error.message);
  return { orderId, refundId, refundStatus };
}
