import type { DeliveryAssignmentSummary, DeliveryOrderDetail, DeliveryState, OrderStatus } from '../types';
import { supabase } from '../supabase';
import { apiRequest } from '../apiClient';

function formatAddress(address?: Record<string, string | undefined | null>) {
  if (!address) return '';
  return [address.line1, address.line2, address.city, address.state, address.postal_code]
    .filter(Boolean)
    .join(', ');
}

function getSingle<T>(val: T | T[] | null | undefined): T | null {
  if (!val) return null;
  return Array.isArray(val) ? (val[0] ?? null) : val;
}

export async function fetchDeliveryAssignments(deliveryPartnerId: string): Promise<DeliveryAssignmentSummary[]> {
  const { data, error } = await supabase
    .from('orders')
    .select(
      'id, total_amount, order_status, delivery_status, payment_method, payment_status, placed_at, shipping_address, order_items(quantity, product:products(name))',
    )
    .eq('delivery_partner_id', deliveryPartnerId)
    .order('placed_at', { ascending: false });

  if (error) throw new Error(error.message);

  return (data ?? []).map((order) => {
    const shipping = order.shipping_address as Record<string, string | undefined | null> | null;
    const firstItem = order.order_items?.[0];
    const prod = getSingle(firstItem?.product as any);
    const productName = (prod as any)?.name ?? 'Item';
    const itemsLabel = firstItem ? `${productName} · ${firstItem.quantity} pcs` : '—';

    return {
      id: order.id,
      order_status: order.order_status as OrderStatus,
      delivery_status: (order.delivery_status ?? 'unassigned') as DeliveryState,
      payment_method: order.payment_method as any,
      buyer_name: shipping?.recipient_name ?? 'Customer',
      phone: shipping?.phone ?? undefined,
      address: formatAddress(shipping ?? undefined),
      total_amount: Number(order.total_amount ?? 0),
      items_label: itemsLabel,
      placed_at: order.placed_at,
    } satisfies DeliveryAssignmentSummary;
  });
}

export async function fetchDeliveryOrder(orderId: string) {
  const { data, error } = await supabase
    .from('orders')
    .select('*, order_items(*, product:products(*), variant:product_variants(*))')
    .eq('id', orderId)
    .single();

  if (error) throw new Error(error.message);

  const shipping = (data?.shipping_address as Record<string, string>) ?? {};

  return {
    id: data.id,
    total_amount: Number(data.total_amount ?? 0),
    order_status: data.order_status as OrderStatus,
    placed_at: data.placed_at,
    shipping_address: {
      recipient_name: shipping.recipient_name ?? 'Customer',
      phone: shipping.phone ?? '',
      line1: shipping.line1 ?? '',
      line2: shipping.line2 ?? null,
      city: shipping.city ?? '',
      state: shipping.state ?? '',
      postal_code: shipping.postal_code ?? '',
    },
    order_items:
      data.order_items?.map((item: any) => ({
        id: item.id,
        product: getSingle(item.product),
        variant: getSingle(item.variant),
        quantity: item.quantity,
        total_price: Number(item.total_price ?? 0),
      })) ?? [],
    delivery_otps: null, // Drivers never receive plaintext OTP!
    delivery_status: (data.delivery_status ?? 'unassigned') as DeliveryState,
    delivery_partner_id: data.delivery_partner_id,
    payment_method: data.payment_method,
    payment_confirmed_at: data.payment_confirmed_at,
    pod_image_url: data.pod_image_url ?? null,
  } satisfies DeliveryOrderDetail;
}

export async function updateDeliveryOrderStatus(orderId: string, nextStatus: OrderStatus, deliveryStatus?: DeliveryState) {
  if (nextStatus === 'out_for_delivery') {
    // Generate CSPRNG hashed OTP server-side (never exposes plaintext to driver!)
    await apiRequest(`/api/v1/delivery/${orderId}/otp`, {
      method: 'POST',
      requireAuth: true,
    });
    return;
  }

  const payload: Record<string, unknown> = { order_status: nextStatus };
  if (deliveryStatus) {
    payload.delivery_status = deliveryStatus;
  }

  const { error } = await supabase.from('orders').update(payload).eq('id', orderId);
  if (error) throw new Error(error.message);
}

export async function verifyDeliveryOtp(orderId: string, otpInput: string) {
  const cleaned = otpInput.trim();
  if (!/^\d{6}$/.test(cleaned)) {
    throw new Error('Please enter the 6-digit delivery OTP');
  }
  await apiRequest(`/api/v1/delivery/${orderId}/verify-otp`, {
    method: 'POST',
    body: { otp: cleaned },
    requireAuth: true,
  });
}

export async function confirmCashCollection(orderId: string) {
  await apiRequest(`/api/v1/delivery/${orderId}/cod`, {
    method: 'POST',
    requireAuth: true,
  });
}
