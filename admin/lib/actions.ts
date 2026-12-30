'use server';

import { revalidatePath } from 'next/cache';
import { getSupabaseAdmin } from './supabaseAdmin';
import { requireAdmin } from './auth/adminAccess';
import { recordAdminAudit } from './core/auditLog';
import { getContainer } from './core/container';
import { getQuotaConfig, getRazorpayConfig } from './config/env';
import { validateUpload } from './core/uploadValidator';
import { confirmOrderPaymentSafely, refundPaidOrder } from './core/services/orderService';

export async function listBuyers() {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('profiles')
    .select('id, full_name, phone, is_blocked, created_at, orders:orders!orders_buyer_id_fkey(count)')
    .eq('role', 'buyer')
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);

  const userIds = (data ?? []).map((r: any) => r.id).filter(Boolean);
  const emailMap = await getContainer().auth.listUserEmails(userIds);

  return (data ?? []).map((row: any) => ({
    id: row.id,
    fullName: row.full_name ?? '—',
    phone: row.phone ?? '—',
    email: emailMap.get(row.id) || '—',
    isBlocked: row.is_blocked ?? false,
    orderCount: Array.isArray(row.orders) ? (row.orders[0]?.count ?? 0) : 0,
    createdAt: row.created_at,
  }));
}

export async function listSellers() {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('profiles')
    .select(
      'id, full_name, phone, is_blocked, created_at, seller_profiles:seller_profiles!seller_profiles_id_fkey(business_name, mobile, email, gst_number, pan_number, business_address, bank_account_number, bank_ifsc, bank_account_name, status, rejected_reason), products:products!products_seller_id_fkey(count)',
    )
    .eq('role', 'seller')
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);

  const userIds = (data ?? []).map((r: any) => r.id).filter(Boolean);
  const emailMap = await getContainer().auth.listUserEmails(userIds);

  return (data ?? []).map((row: any) => {
    const sp = Array.isArray(row.seller_profiles) ? row.seller_profiles[0] : row.seller_profiles;
    return {
      id: row.id,
      fullName: row.full_name ?? '—',
      phone: row.phone ?? '—',
      businessName: sp?.business_name ?? '—',
      mobile: sp?.mobile || row.phone || '—',
      email: sp?.email || emailMap.get(row.id) || '—',
      gst: sp?.gst_number ?? '—',
      pan: sp?.pan_number ?? '—',
      address: sp?.business_address ?? '—',
      bankAccount: sp?.bank_account_number ?? '—',
      bankIfsc: sp?.bank_ifsc ?? '—',
      bankName: sp?.bank_account_name ?? '—',
      status: sp?.status ?? 'pending',
      rejectedReason: sp?.rejected_reason ?? null,
      isBlocked: row.is_blocked ?? false,
      productCount: Array.isArray(row.products) ? (row.products[0]?.count ?? 0) : 0,
      createdAt: row.created_at,
    };
  });
}


export async function approveSeller(id: string) {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from('seller_profiles')
    .update({ status: 'approved', rejected_reason: null })
    .eq('id', id);
  if (error) throw new Error(error.message);
  revalidatePath('/sellers');
}

export async function rejectSeller(id: string) {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from('seller_profiles').update({ status: 'rejected' }).eq('id', id);
  if (error) throw new Error(error.message);
  revalidatePath('/sellers');
}

export async function suspendSeller(id: string) {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from('seller_profiles').update({ status: 'suspended' }).eq('id', id);
  if (error) throw new Error(error.message);
  revalidatePath('/sellers');
}

export async function toggleUserBlock(userId: string, isBlocked: boolean) {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from('profiles')
    .update({ is_blocked: isBlocked })
    .eq('id', userId);
  if (error) throw new Error(error.message);
  revalidatePath('/buyers');
  revalidatePath('/sellers');
}

export async function listProducts() {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('products')
    .select('id, name, price, status, created_at, seller:profiles!products_seller_id_fkey(full_name), product_images(count)')
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map((row: any) => ({
    id: row.id,
    name: row.name,
    price: Number(row.price ?? 0),
    status: row.status,
    sellerName: row.seller?.full_name ?? '—',
    imageCount: Array.isArray(row.product_images) ? (row.product_images[0]?.count ?? 0) : 0,
    createdAt: row.created_at,
  }));
}

export async function deleteProduct(id: string) {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from('products').delete().eq('id', id);
  if (error) throw new Error(error.message);
  revalidatePath('/products');
}

export async function listOrders() {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('orders')
    .select(`
      id, total_amount, order_status, payment_status, utr_number, placed_at, payment_method, payment_confirmed_at,
      shipping_type, transporter_name, vehicle_number, lr_number, lr_image_url, package_image_url, pod_image_url, estimated_delivery_at,
      buyer:profiles!orders_buyer_id_fkey(full_name),
      seller:profiles!orders_seller_id_fkey(full_name, seller_profiles(business_name))
    `)
    .order('placed_at', { ascending: false });

  if (error) throw new Error(error.message);
  return (data ?? []).map((row: any) => {
    const sp = Array.isArray(row.seller?.seller_profiles) ? row.seller?.seller_profiles[0] : row.seller?.seller_profiles;
    return {
      id: row.id,
      amount: Number(row.total_amount ?? 0),
      status: row.order_status,
      paymentStatus: row.payment_status || (row.payment_confirmed_at ? 'paid' : 'pending'),
      utrNumber: row.utr_number,
      placedAt: row.placed_at,
      paymentMethod: row.payment_method || 'online',
      paymentConfirmedAt: row.payment_confirmed_at,
      shippingType: row.shipping_type || 'retail',
      transporterName: row.transporter_name,
      vehicleNumber: row.vehicle_number,
      lrNumber: row.lr_number,
      lrImageUrl: row.lr_image_url,
      packageImageUrl: row.package_image_url,
      podImageUrl: row.pod_image_url,
      estimatedDeliveryAt: row.estimated_delivery_at,
      buyerName: row.buyer?.full_name ?? 'Customer',
      sellerName: sp?.business_name || row.seller?.full_name || 'Seller',
    };
  });
}

export async function updateOrderWholesaleDetails(
  orderId: string,
  details: {
    order_status?: string;
    shipping_type?: 'retail' | 'wholesale';
    transporter_name?: string;
    vehicle_number?: string;
    lr_number?: string;
    lr_image_url?: string;
    package_image_url?: string;
    pod_image_url?: string;
    estimated_delivery_at?: string;
  }
) {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from('orders')
    .update({
      ...details,
      updated_at: new Date().toISOString(),
    })
    .eq('id', orderId);

  if (error) throw new Error(error.message);
  revalidatePath('/orders');
  revalidatePath('/deliveries');
}

export async function markOrderAsPaid(orderId: string) {
  const admin = await requireAdmin();
  await confirmOrderPaymentSafely(orderId);
  await recordAdminAudit(admin, 'order.mark_paid', 'order', orderId);
  revalidatePath('/orders');
  revalidatePath('/deliveries');
  revalidatePath('/revenue');
}

export async function processOrderRefund(orderId: string, reason?: string) {
  const admin = await requireAdmin();
  const res = await refundPaidOrder(orderId, reason);
  await recordAdminAudit(admin, 'order.refund', 'order', orderId, { reason, refundId: res.refundId });
  revalidatePath('/orders');
  revalidatePath('/revenue');
  return res;
}

export async function listDeliveries() {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  try {
    const { data, error } = await supabase
      .from('orders')
      .select(`
        id, order_status, delivery_status, delivery_partner_id, total_amount, placed_at, shipping_address,
        shipping_type, transporter_name, vehicle_number, lr_number, lr_image_url, package_image_url, pod_image_url, estimated_delivery_at
      `)
      .order('placed_at', { ascending: false });

    if (error) {
      console.warn('listDeliveries warning:', error.message);
      const { data: simpleData } = await supabase
        .from('orders')
        .select('*')
        .order('placed_at', { ascending: false });

      return (simpleData ?? []).map((row: any) => ({
        id: row.id,
        orderStatus: row.order_status,
        deliveryStatus: row.delivery_status || 'unassigned',
        totalAmount: Number(row.total_amount ?? 0),
        placedAt: row.placed_at,
        address: row.shipping_address,
        shippingType: row.shipping_type || 'retail',
        transporterName: row.transporter_name,
        vehicleNumber: row.vehicle_number,
        lrNumber: row.lr_number,
        lrImageUrl: row.lr_image_url,
        packageImageUrl: row.package_image_url,
        podImageUrl: row.pod_image_url,
        estimatedDeliveryAt: row.estimated_delivery_at,
        assignedPartner: null,
      }));
    }

    return (data ?? []).map((row: any) => ({
      id: row.id,
      orderStatus: row.order_status,
      deliveryStatus: row.delivery_status || 'unassigned',
      deliveryPartnerId: row.delivery_partner_id || row.delivery_partner?.id || null,
      totalAmount: Number(row.total_amount ?? 0),
      placedAt: row.placed_at,
      address: row.shipping_address,
      shippingType: row.shipping_type || 'retail',
      transporterName: row.transporter_name,
      vehicleNumber: row.vehicle_number,
      lrNumber: row.lr_number,
      lrImageUrl: row.lr_image_url,
      packageImageUrl: row.package_image_url,
      podImageUrl: row.pod_image_url,
      estimatedDeliveryAt: row.estimated_delivery_at,
      assignedPartner: row.delivery_partner ? {
        id: row.delivery_partner.id,
        name: row.delivery_partner.name,
        phone: row.delivery_partner.phone,
      } : null,
    }));
  } catch (err: any) {
    console.error('listDeliveries error:', err);
    return [];
  }
}

export async function listDeliveryPartners() {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('delivery_accounts')
    .select('id, profile_id, full_name, email, phone, code, vehicle_type, vehicle_details, status, account_status, is_blocked, created_at')
    .order('created_at', { ascending: false });

  if (error) {
    console.warn('listDeliveryPartners error:', error.message);
    return [];
  }

  return (data ?? []).map((row: any) => ({
    id: row.profile_id || row.id,
    fullName: row.full_name || 'Delivery Partner',
    phone: row.phone || '—',
    email: row.email || '—',
    code: row.code || String(row.id).slice(0, 8).toUpperCase(),
    vehicleDetails: row.vehicle_details || row.vehicle_type || '—',
    status: row.status || 'unassigned',
    accountStatus: (row.account_status || 'pending') as 'pending' | 'approved' | 'rejected' | 'suspended',
    isBlocked: Boolean(row.is_blocked),
    createdAt: row.created_at,
  }));
}

export async function createDeliveryPartner(
  input: FormData | { fullName?: string; name?: string; email?: string; phone?: string; vehicleDetails?: string; vehicle_type?: string }
) {
  const admin = await requireAdmin();
  const supabase = getSupabaseAdmin();
  let fullName = '';
  let email = '';
  let phone = '';
  let vehicle = '';

  if (input instanceof FormData) {
    fullName = String(input.get('name') ?? input.get('fullName') ?? '').trim();
    email = String(input.get('email') ?? '').trim().toLowerCase();
    phone = String(input.get('phone') ?? '').trim();
    vehicle = String(input.get('vehicle') ?? input.get('vehicleDetails') ?? '').trim();
  } else {
    fullName = (input.fullName || input.name || '').trim();
    email = (input.email || '').trim().toLowerCase();
    phone = (input.phone || '').trim();
    vehicle = (input.vehicleDetails || input.vehicle_type || '').trim();
  }

  if (!fullName || !email || !phone) {
    throw new Error('Full name, email, and phone are required.');
  }

  // Send real passwordless invite email (NEVER hardcode passwords!)
  const invited = await getContainer().auth.inviteUserByEmail(email, {
    full_name: fullName,
    role: 'delivery',
  });

  await supabase.from('profiles').upsert({
    id: invited.id,
    full_name: fullName,
    phone,
    role: 'delivery',
    is_blocked: false,
  });

  const code = `DLV-${invited.id.slice(0, 6).toUpperCase()}`;
  const { error } = await supabase.from('delivery_accounts').upsert(
    {
      profile_id: invited.id,
      full_name: fullName,
      email,
      phone,
      vehicle_details: vehicle || null,
      vehicle_type: vehicle || null,
      code,
      account_status: 'approved',
      status: 'unassigned',
      is_blocked: false,
    },
    { onConflict: 'profile_id' }
  );

  if (error) throw new Error(error.message);
  await recordAdminAudit(admin, 'delivery.invite_partner', 'delivery_account', invited.id, { email, code });
  revalidatePath('/deliveries');
  return { email, code, invited: true };
}

export async function blockDeliveryPartner(id: string, isBlocked: boolean) {
  const admin = await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from('delivery_accounts')
    .update({ is_blocked: isBlocked })
    .or(`profile_id.eq.${id},id.eq.${id}`);
  if (error) throw new Error(error.message);
  await supabase.from('profiles').update({ is_blocked: isBlocked }).eq('id', id);
  await recordAdminAudit(admin, isBlocked ? 'delivery.block' : 'delivery.unblock', 'delivery_account', id);
  revalidatePath('/deliveries');
}

export async function deleteDeliveryPartner(id: string) {
  const admin = await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from('delivery_accounts')
    .delete()
    .or(`profile_id.eq.${id},id.eq.${id}`);
  if (error) throw new Error(error.message);
  await recordAdminAudit(admin, 'delivery.delete', 'delivery_account', id);
  revalidatePath('/deliveries');
}

export async function updateDeliveryPartnerStatus(id: string, status: string) {
  const admin = await requireAdmin();
  if (!['pending', 'approved', 'rejected', 'suspended'].includes(status)) {
    throw new Error('Invalid delivery account status');
  }
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from('delivery_accounts')
    .update({ account_status: status })
    .or(`profile_id.eq.${id},id.eq.${id}`);
  if (error) throw new Error(error.message);
  await recordAdminAudit(admin, 'delivery.status_update', 'delivery_account', id, { status });
  revalidatePath('/deliveries');
}

export async function assignDeliveryPartner(orderId: string, partnerId: string | null) {
  const admin = await requireAdmin();
  await getContainer().delivery.assignPartner(orderId, partnerId || null);
  await recordAdminAudit(admin, 'order.assign_delivery', 'order', orderId, { partnerId });
  revalidatePath('/deliveries');
}

export async function listReviews() {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('reviews')
    .select(`
      id, rating, comment, is_reported, created_at,
      product:products(name),
      buyer:profiles!reviews_buyer_id_fkey(full_name)
    `)
    .order('created_at', { ascending: false });

  if (error) throw new Error(error.message);
  return (data ?? []).map((row: any) => ({
    id: row.id,
    rating: row.rating ?? 5,
    comment: row.comment ?? '',
    isReported: row.is_reported ?? false,
    createdAt: row.created_at,
    productName: row.product?.name ?? 'Product',
    buyerName: row.buyer?.full_name ?? 'Buyer',
  }));
}

export async function deleteReview(id: string) {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from('reviews').delete().eq('id', id);
  if (error) throw new Error(error.message);
  revalidatePath('/reviews');
}

export async function listBanners() {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('home_banners')
    .select('*')
    .order('display_order', { ascending: true });

  if (error) throw new Error(error.message);
  return (data ?? []).map((row: any) => ({
    id: row.id,
    title: row.title ?? '',
    imageUrl: row.image_url,
    linkUrl: row.link_url ?? '',
    active: row.active ?? true,
    displayOrder: row.display_order ?? 0,
    createdAt: row.created_at,
  }));
}

export async function createBanner(formData: FormData) {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const title = String(formData.get('title') ?? '');
  const linkUrl = String(formData.get('linkUrl') ?? '');
  const displayOrder = Number(formData.get('displayOrder') ?? 0);
  const active = formData.get('active') === 'true';
  const image = formData.get('image') as File | null;

  if (!image || image.size === 0) throw new Error('Please select an image.');
  if (linkUrl && !/^https?:\/\//i.test(linkUrl)) {
    throw new Error('Link URL must start with http:// or https://');
  }

  const bytes = new Uint8Array(await image.arrayBuffer());
  const validated = validateUpload('banner-image', bytes);
  const storage = getContainer().storage;
  await storage.upload(validated.bucket, validated.safeFilename, bytes, validated.detectedMime);
  const publicUrl = storage.getPublicUrl(validated.bucket, validated.safeFilename);

  const { error: insertError } = await supabase.from('home_banners').insert({
    title,
    image_url: publicUrl,
    link_url: linkUrl || null,
    display_order: displayOrder,
    active,
  });
  if (insertError) {
    // Prevent orphaned storage object on DB failure
    await storage.remove(validated.bucket, validated.safeFilename);
    throw new Error(insertError.message);
  }

  revalidatePath('/banners');
}

export async function deleteBanner(id: string) {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { data: existing } = await supabase
    .from('home_banners')
    .select('image_url')
    .eq('id', id)
    .maybeSingle();

  const { error } = await supabase.from('home_banners').delete().eq('id', id);
  if (error) throw new Error(error.message);

  // Clean up image file from storage after DB delete succeeds
  const marker = '/home-banners/';
  const idx = existing?.image_url?.indexOf(marker) ?? -1;
  if (idx >= 0 && existing?.image_url) {
    await getContainer().storage.remove('home-banners', existing.image_url.slice(idx + marker.length));
  }
  revalidatePath('/banners');
}

export async function toggleBannerActive(id: string, active: boolean) {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from('home_banners').update({ active }).eq('id', id);
  if (error) throw new Error(error.message);
  revalidatePath('/banners');
}

export async function listCategories() {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('categories')
    .select('*')
    .order('display_order', { ascending: true });

  if (error) throw new Error(error.message);
  return (data ?? []).map((row: any) => ({
    id: row.id,
    name: row.name,
    slug: row.slug || row.name.toLowerCase().replace(/\s+/g, '-'),
    iconUrl: row.icon_url,
    displayOrder: row.display_order ?? 0,
    createdAt: row.created_at,
  }));
}

export async function createCategory(formData: FormData) {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const name = String(formData.get('name') ?? '').trim();
  const displayOrder = Number(formData.get('displayOrder') ?? 0);
  if (!name) throw new Error('Category name is required.');

  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  const image = formData.get('image') as File | null;
  let iconUrl: string | null = null;

  if (image && image.size > 0) {
    const extension = image.name.split('.').pop()?.toLowerCase() || 'jpg';
    const path = `category_${Date.now()}.${extension}`;
    const { error: uploadError } = await supabase.storage
      .from('home-banners')
      .upload(path, image, { contentType: image.type, upsert: true });
    if (!uploadError) {
      const { data: publicUrlData } = supabase.storage.from('home-banners').getPublicUrl(path);
      iconUrl = publicUrlData.publicUrl;
    }
  }

  const { error } = await supabase.from('categories').insert({
    name,
    slug,
    icon_url: iconUrl,
    display_order: displayOrder,
  });

  if (error) throw new Error(error.message);
  revalidatePath('/categories');
  revalidatePath('/products');
}

export async function deleteCategory(id: string) {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from('categories').delete().eq('id', id);
  if (error) throw new Error(error.message);
  revalidatePath('/categories');
  revalidatePath('/products');
}


export async function getCommissionSettings() {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('commission_settings')
    .select('*')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error && error.code !== 'PGRST116') console.error(error);

  const percent = Number(data?.commission_percent ?? 5.0);
  const mode = (data?.commission_mode || 'flat') as 'flat' | 'tiered';

  return {
    commission_percent: percent,
    commission_mode: mode,
    percent,
    mode,
  };
}

export async function updateCommissionPercent(percent: number) {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { data: existing } = await supabase
    .from('commission_settings')
    .select('id')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existing) {
    const { error } = await supabase
      .from('commission_settings')
      .update({ commission_percent: percent })
      .eq('id', existing.id);
    if (error) throw new Error(error.message);
  } else {
    const { error } = await supabase
      .from('commission_settings')
      .insert({ commission_percent: percent });
    if (error) throw new Error(error.message);
  }
  revalidatePath('/revenue');
}

export async function listCommissionSlabs() {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('commission_slabs')
    .select('*')
    .order('min_price', { ascending: true });
  if (error) throw new Error(error.message);
  return data || [];
}

export async function createCommissionSlab(minPrice: number, maxPrice: number | null, percent: number) {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from('commission_slabs')
    .insert({
      min_price: minPrice,
      max_price: maxPrice,
      percent: percent,
    });
  if (error) throw new Error(error.message);
  revalidatePath('/revenue');
}

export async function deleteCommissionSlab(id: string) {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from('commission_slabs').delete().eq('id', id);
  if (error) throw new Error(error.message);
  revalidatePath('/revenue');
}

export async function updateCommissionMode(mode: 'flat' | 'tiered') {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { data: existing } = await supabase
    .from('commission_settings')
    .select('id')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existing) {
    const { error } = await supabase
      .from('commission_settings')
      .update({ commission_mode: mode })
      .eq('id', existing.id);
    if (error) throw new Error(error.message);
  } else {
    const { error } = await supabase
      .from('commission_settings')
      .insert({ commission_mode: mode });
    if (error) throw new Error(error.message);
  }
  revalidatePath('/revenue');
}

export async function getSponsoredListings() {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('products')
    .select('id, name, sponsored_until, seller:profiles!products_seller_id_fkey(full_name)')
    .not('sponsored_until', 'is', null)
    .gte('sponsored_until', new Date().toISOString())
    .order('sponsored_until', { ascending: false });

  if (error) throw new Error(error.message);
  return (data ?? []).map((row: any) => ({
    id: row.id,
    productName: row.name,
    sellerName: row.seller?.full_name ?? 'Seller',
    endsAt: row.sponsored_until,
  }));
}


export async function createSponsoredListing(productId: string, packageTypeOrDays?: any, numDays?: number) {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const days = typeof numDays === 'number' ? numDays : (typeof packageTypeOrDays === 'number' ? packageTypeOrDays : 30);
  const until = new Date();
  until.setDate(until.getDate() + days);

  const { error } = await supabase
    .from('products')
    .update({ sponsored_until: until.toISOString() })
    .eq('id', productId);

  if (error) throw new Error(error.message);
  revalidatePath('/revenue');
}

export async function getAdminPayoutStats() {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { data: paidOrders } = await supabase
    .from('orders')
    .select('total_amount, commission_amount, payment_method, payment_status')
    .eq('payment_status', 'paid')
    .neq('order_status', 'cancelled');

  const { data: pendingPayoutsData } = await supabase
    .from('payouts')
    .select('amount')
    .eq('status', 'pending');

  const { data: paidPayoutsData } = await supabase
    .from('payouts')
    .select('amount')
    .eq('status', 'paid');

  const rows = paidOrders ?? [];
  const onlineTotal = rows
    .filter((o: any) => o.payment_method === 'online' || o.payment_method === 'upi_qr')
    .reduce((acc: number, o: any) => acc + Number(o.total_amount ?? 0), 0);
  const codTotal = rows
    .filter((o: any) => o.payment_method === 'cod')
    .reduce((acc: number, o: any) => acc + Number(o.total_amount ?? 0), 0);
  const totalCommission = rows.reduce((acc: number, o: any) => acc + Number(o.commission_amount ?? 0), 0);
  const pendingPayoutsTotal = (pendingPayoutsData ?? []).reduce((acc: number, p: any) => acc + Number(p.amount ?? 0), 0);
  const paidPayoutsTotal = (paidPayoutsData ?? []).reduce((acc: number, p: any) => acc + Number(p.amount ?? 0), 0);

  return { onlineTotal, codTotal, totalCommission, pendingPayoutsTotal, paidPayoutsTotal };
}

export async function listPendingPayouts() {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('payouts')
    .select('id, amount, status, created_at, notes, payment_proof_url, seller:profiles!payouts_seller_id_fkey(id, full_name, seller_profiles(business_name, bank_account_number, bank_ifsc, bank_account_name)), order:orders!payouts_order_id_fkey(id, subtotal_amount, commission_amount, total_amount, payment_method, placed_at, payment_confirmed_at)')
    .eq('status', 'pending')
    .order('created_at', { ascending: false });

  if (error) throw new Error(error.message);
  return (data ?? []).map((row: any) => {
    const sp = Array.isArray(row.seller?.seller_profiles) ? row.seller?.seller_profiles[0] : row.seller?.seller_profiles;
    return {
      id: row.id,
      amount: Number(row.amount ?? 0),
      status: row.status,
      createdAt: row.created_at,
      sellerId: row.seller?.id ?? '',
      sellerName: sp?.business_name || row.seller?.full_name || 'Seller',
      bankAccount: sp?.bank_account_number || '—',
      bankIfsc: sp?.bank_ifsc || '—',
      bankName: sp?.bank_account_name || '—',
      orderId: row.order?.id ?? '',
      subtotalAmount: Number(row.order?.subtotal_amount ?? 0),
      commissionAmount: Number(row.order?.commission_amount ?? 0),
      totalAmount: Number(row.order?.total_amount ?? 0),
      paymentMethod: row.order?.payment_method ?? 'online',
      orderPlacedAt: row.order?.placed_at ?? '',
      paymentConfirmedAt: row.order?.payment_confirmed_at ?? '',
    };
  });
}


export async function markPayoutAsPaid(payoutId: string, paymentProofUrl?: string) {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { data: adminUser } = await supabase
    .from('profiles')
    .select('id')
    .eq('role', 'admin')
    .limit(1)
    .maybeSingle();

  const payload: any = {
    status: 'paid',
    paid_at: new Date().toISOString(),
    marked_by_admin: adminUser?.id || null,
  };
  if (paymentProofUrl) {
    payload.payment_proof_url = paymentProofUrl;
  }

  const { error } = await supabase
    .from('payouts')
    .update(payload)
    .eq('id', payoutId);

  if (error) throw new Error(error.message);
  revalidatePath('/revenue');
}

export async function markSellerPayoutsAsPaid(sellerId: string, paymentProofUrl?: string) {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { data: adminUser } = await supabase
    .from('profiles')
    .select('id')
    .eq('role', 'admin')
    .limit(1)
    .maybeSingle();

  const payload: any = {
    status: 'paid',
    paid_at: new Date().toISOString(),
    marked_by_admin: adminUser?.id || null,
  };
  if (paymentProofUrl) {
    payload.payment_proof_url = paymentProofUrl;
  }

  const { error } = await supabase
    .from('payouts')
    .update(payload)
    .eq('seller_id', sellerId)
    .eq('status', 'pending');

  if (error) throw new Error(error.message);
  revalidatePath('/revenue');
}

export async function getSystemSettings() {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const rzpEnv = getRazorpayConfig();
  const { data, error } = await supabase
    .from('system_settings')
    .select('active_gateway_mode, razorpay_live_key_id, admin_bank_account_name, admin_bank_account_number, admin_bank_ifsc, admin_bank_name, phonepe_merchant_id, phonepe_salt_index, paytm_merchant_id, admin_upi_id, admin_upi_name, admin_qr_image_url')
    .eq('id', 1)
    .maybeSingle();

  if (error && error.code !== 'PGRST116') {
    console.error('Failed to fetch system settings', error);
  }

  // NEVER return plaintext API secrets to browser clients!
  return {
    razorpay_live_key_id: rzpEnv.keyId || data?.razorpay_live_key_id || '',
    razorpay_live_key_secret: '', // Managed strictly via RAZORPAY_KEY_SECRET env var
    razorpay_secret_configured: rzpEnv.isConfigured,
    razorpay_webhook_configured: rzpEnv.isWebhookConfigured,
    admin_bank_account_name: data?.admin_bank_account_name || '',
    admin_bank_account_number: data?.admin_bank_account_number || '',
    admin_bank_ifsc: data?.admin_bank_ifsc || '',
    admin_bank_name: data?.admin_bank_name || '',
    active_gateway_mode: (data?.active_gateway_mode as 'razorpay' | 'phonepe' | 'paytm' | 'upi_qr') || 'razorpay',
    phonepe_merchant_id: data?.phonepe_merchant_id || '',
    phonepe_salt_key: '', // Never exposed; PhonePe not yet implemented
    phonepe_salt_index: data?.phonepe_salt_index || '1',
    paytm_merchant_id: data?.paytm_merchant_id || '',
    paytm_merchant_key: '', // Never exposed; Paytm not yet implemented
    admin_upi_id: data?.admin_upi_id || '',
    admin_upi_name: data?.admin_upi_name || '',
    admin_qr_image_url: data?.admin_qr_image_url || '',
  };
}

export async function updateSystemSettings(settings: {
  razorpay_live_key_id: string;
  razorpay_live_key_secret?: string;
  admin_bank_account_name: string;
  admin_bank_account_number: string;
  admin_bank_ifsc: string;
  admin_bank_name: string;
  active_gateway_mode?: 'razorpay' | 'phonepe' | 'paytm' | 'upi_qr';
  phonepe_merchant_id?: string;
  phonepe_salt_key?: string;
  phonepe_salt_index?: string;
  paytm_merchant_id?: string;
  paytm_merchant_key?: string;
  admin_upi_id?: string;
  admin_upi_name?: string;
  admin_qr_image_url?: string;
}) {
  const admin = await requireAdmin();
  const mode = settings.active_gateway_mode || 'razorpay';
  if (mode === 'phonepe' || mode === 'paytm') {
    throw new Error('PhonePe and Paytm integrations are not yet implemented. Please select Razorpay or Direct UPI QR.');
  }

  // Strictly persist ONLY non-secret configuration (secrets live in server env vars!)
  const safePayload = {
    id: 1,
    active_gateway_mode: mode,
    razorpay_live_key_id: settings.razorpay_live_key_id?.trim() || null,
    admin_bank_account_name: settings.admin_bank_account_name?.trim() || '',
    admin_bank_account_number: settings.admin_bank_account_number?.trim() || '',
    admin_bank_ifsc: settings.admin_bank_ifsc?.trim().toUpperCase() || '',
    admin_bank_name: settings.admin_bank_name?.trim() || '',
    admin_upi_id: settings.admin_upi_id?.trim() || null,
    admin_upi_name: settings.admin_upi_name?.trim() || null,
    admin_qr_image_url: settings.admin_qr_image_url?.trim() || null,
    updated_at: new Date().toISOString(),
  };

  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from('system_settings').upsert(safePayload);

  if (error) throw new Error(error.message);
  await recordAdminAudit(admin, 'settings.update', 'system_settings', '1', { active_gateway_mode: mode });
  revalidatePath('/settings');
  revalidatePath('/revenue');
}

export async function uploadAdminQrImage(formData: FormData): Promise<string> {
  const admin = await requireAdmin();
  const file = formData.get('file');
  if (!(file instanceof File)) throw new Error('No QR image file provided');

  const bytes = new Uint8Array(await file.arrayBuffer());
  const validated = validateUpload('upi-qr', bytes);
  const storage = getContainer().storage;
  await storage.upload(validated.bucket, validated.safeFilename, bytes, validated.detectedMime);
  await recordAdminAudit(admin, 'settings.upload_qr', 'storage', validated.safeFilename);

  return storage.getPublicUrl(validated.bucket, validated.safeFilename);
}

export async function uploadPayoutProof(formData: FormData): Promise<string> {
  const admin = await requireAdmin();
  const file = formData.get('file');
  if (!(file instanceof File)) throw new Error('No file provided');

  const bytes = new Uint8Array(await file.arrayBuffer());
  const validated = validateUpload('payout-receipt', bytes);
  const storage = getContainer().storage;
  await storage.upload(validated.bucket, validated.safeFilename, bytes, validated.detectedMime);
  await recordAdminAudit(admin, 'payout.upload_proof', 'storage', validated.safeFilename);

  // Private bucket: return short-lived signed URL for immediate display (store path when migrating UI)
  return storage.createSignedUrl(validated.bucket, validated.safeFilename, 3600);
}

export async function getDatabaseUsage() {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc('get_database_size_bytes');
  if (error && !error.message.includes('function') && !error.message.includes('does not exist')) {
    console.error(error);
  }
  const usedBytes = Number(data ?? 0);
  const totalBytes = 500 * 1024 * 1024;
  return {
    usedBytes,
    totalBytes,
    usedPercent: totalBytes > 0 ? Math.min(100, Math.round((usedBytes / totalBytes) * 1000) / 10) : 0,
    remainingBytes: Math.max(0, totalBytes - usedBytes),
  };
}

export interface StorageHealthStats {
  db: {
    usedMb: number;
    totalMb: number;
    usedPercent: number;
    remainingMb: number;
    statusLabel: string;
    statusColor: 'green' | 'amber' | 'red';
  };
  media: {
    usedMb: number;
    totalMb: number;
    usedPercent: number;
    remainingMb: number;
    statusLabel: string;
    statusColor: 'green' | 'amber' | 'red';
    bucketBreakdown: Array<{ name: string; label: string; usedMb: number; fileCount: number }>;
  };
  isOverallHealthy: boolean;
  adviceMessage: string;
}

export async function getStorageHealthStats(): Promise<StorageHealthStats> {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const { dbQuotaMb, storageQuotaMb } = getQuotaConfig();

  // 1. Fetch Database Storage (configurable via DB_QUOTA_MB)
  let dbUsedBytes = 0;
  let dbAvailable = true;
  try {
    const { data, error } = await supabase.rpc('get_database_size_bytes');
    if (error) {
      dbAvailable = false;
    } else {
      dbUsedBytes = Number(data ?? 0);
    }
  } catch {
    dbAvailable = false;
  }

  const dbTotalMb = dbQuotaMb;
  const dbUsedMb = Math.round((dbUsedBytes / (1024 * 1024)) * 10) / 10;
  const dbPercent = Math.min(100, Math.round((dbUsedMb / dbTotalMb) * 1000) / 10);
  const dbRemainingMb = Math.max(0, Math.round((dbTotalMb - dbUsedMb) * 10) / 10);

  let dbStatusLabel = dbAvailable ? 'Healthy' : 'Telemetry Unavailable';
  let dbStatusColor: 'green' | 'amber' | 'red' = dbAvailable ? 'green' : 'amber';
  if (dbAvailable && dbPercent >= 90) {
    dbStatusLabel = 'Database Almost Full';
    dbStatusColor = 'red';
  } else if (dbAvailable && dbPercent >= 75) {
    dbStatusLabel = 'Getting High';
    dbStatusColor = 'amber';
  }

  // 2. Fetch Accurate Recursive Media & File Storage via SQL RPC (no 1,000-file root cap!)
  const bucketLabels: Record<string, string> = {
    'product-images': 'Product Photos',
    'payout-receipts': 'Payment Receipts (Private)',
    'delivery-proofs': 'Delivery Proofs & Bilty (Private)',
    'kyc-docs': 'Seller KYC Docs (Private)',
    'home-banners': 'Home Banners, Icons & QR',
  };

  let totalMediaBytes = 0;
  let mediaAvailable = true;
  const bucketBreakdown: Array<{ name: string; label: string; usedMb: number; fileCount: number }> = [];

  try {
    const rows = await getContainer().storage.getUsageByBucket();
    for (const r of rows) {
      totalMediaBytes += r.totalBytes;
      bucketBreakdown.push({
        name: r.bucketId,
        label: bucketLabels[r.bucketId] || r.bucketId,
        usedMb: Math.round((r.totalBytes / (1024 * 1024)) * 10) / 10,
        fileCount: r.fileCount,
      });
    }
  } catch {
    mediaAvailable = false;
  }

  const mediaTotalMb = storageQuotaMb;
  const mediaUsedMb = Math.round((totalMediaBytes / (1024 * 1024)) * 10) / 10;
  const mediaPercent = Math.min(100, Math.round((mediaUsedMb / mediaTotalMb) * 1000) / 10);
  const mediaRemainingMb = Math.max(0, Math.round((mediaTotalMb - mediaUsedMb) * 10) / 10);

  let mediaStatusLabel = mediaAvailable ? 'Healthy' : 'Telemetry Unavailable';
  let mediaStatusColor: 'green' | 'amber' | 'red' = mediaAvailable ? 'green' : 'amber';
  if (mediaAvailable && mediaPercent >= 90) {
    mediaStatusLabel = 'Photo Space Almost Full';
    mediaStatusColor = 'red';
  } else if (mediaAvailable && mediaPercent >= 75) {
    mediaStatusLabel = 'Getting High';
    mediaStatusColor = 'amber';
  }

  const isOverallHealthy = dbAvailable && mediaAvailable && dbPercent < 80 && mediaPercent < 80;

  let adviceMessage = !dbAvailable || !mediaAvailable
    ? 'Live storage telemetry is unavailable until the latest database migration is applied. Do not assume usage is zero.'
    : `You have ${mediaRemainingMb} MB of file storage and ${dbRemainingMb} MB of database memory remaining out of your configured ${mediaTotalMb} MB / ${dbTotalMb} MB limits.`;
  if (mediaAvailable && mediaPercent >= 80) {
    adviceMessage = `File storage is reaching ${mediaPercent}% of your ${mediaTotalMb} MB limit. Consider removing unused images or upgrading your plan.`;
  } else if (dbAvailable && dbPercent >= 80) {
    adviceMessage = `Database memory is reaching ${dbPercent}% of your ${dbTotalMb} MB limit. Consider upgrading your database plan.`;
  }

  return {
    db: {
      usedMb: dbUsedMb,
      totalMb: dbTotalMb,
      usedPercent: dbPercent,
      remainingMb: dbRemainingMb,
      statusLabel: dbStatusLabel,
      statusColor: dbStatusColor,
    },
    media: {
      usedMb: mediaUsedMb,
      totalMb: mediaTotalMb,
      usedPercent: mediaPercent,
      remainingMb: mediaRemainingMb,
      statusLabel: mediaStatusLabel,
      statusColor: mediaStatusColor,
      bucketBreakdown,
    },
    isOverallHealthy,
    adviceMessage,
  };
}

