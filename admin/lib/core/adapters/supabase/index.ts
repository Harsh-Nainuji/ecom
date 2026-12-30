import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import type { CommissionRule, CommissionSlab } from '@/lib/core/pricing';
import type { OrderStatus } from '@/lib/core/stateMachine';
import { Errors } from '@/lib/core/errors';
import type {
  CreateOrderInput,
  IAuthProvider,
  IDeliveryRepository,
  IInventoryRepository,
  IOrderRepository,
  IProductRepository,
  ISellerRepository,
  IStorageProvider,
  IUserRepository,
} from '@/lib/core/ports';

/** Safely normalizes PostgREST joins (handles both single object and 1-element array). */
export function normalizeSingle<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

export class SupabaseAuthProvider implements IAuthProvider {
  async verifyToken(jwt: string) {
    const { data, error } = await getSupabaseAdmin().auth.getUser(jwt);
    if (error || !data?.user) return null;
    return { id: data.user.id, email: data.user.email || '' };
  }

  async deleteUser(userId: string) {
    const { error } = await getSupabaseAdmin().auth.admin.deleteUser(userId);
    if (error) throw new Error(error.message);
  }

  async inviteUserByEmail(email: string, metadata?: Record<string, unknown>) {
    const { data, error } = await getSupabaseAdmin().auth.admin.inviteUserByEmail(email, { data: metadata });
    if (error || !data?.user) throw new Error(error?.message || 'Failed to invite user');
    return { id: data.user.id };
  }

  async listUserEmails(userIds: string[]): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    if (userIds.length === 0) return map;

    const { data, error } = await getSupabaseAdmin().rpc('admin_list_user_emails', {
      p_user_ids: userIds,
    });
    if (!error && Array.isArray(data)) {
      for (const row of data as Array<{ id: string; email: string }>) {
        if (row.id && row.email) map.set(row.id, row.email);
      }
      return map;
    }

    // Fallback pagination loop if migration RPC isn't applied yet (never stops at 1000!)
    let page = 1;
    const perPage = 1000;
    const targetSet = new Set(userIds);
    while (map.size < targetSet.size) {
      const res = await getSupabaseAdmin().auth.admin.listUsers({ page, perPage });
      const users = res.data?.users ?? [];
      if (users.length === 0) break;
      for (const u of users) {
        if (targetSet.has(u.id) && u.email) map.set(u.id, u.email);
      }
      if (users.length < perPage) break;
      page += 1;
    }
    return map;
  }
}

export class SupabaseInventoryRepository implements IInventoryRepository {
  async reserveStock(buyerId: string, variantId: string, quantity: number, ttlMinutes = 15): Promise<boolean> {
    const { data, error } = await getSupabaseAdmin().rpc('reserve_variant_stock', {
      p_buyer_id: buyerId,
      p_variant_id: variantId,
      p_quantity: quantity,
      p_ttl_minutes: ttlMinutes,
    });
    if (error) {
      console.error('[Inventory] reserve_variant_stock error:', error.message);
      throw Errors.unavailable('Unable to reserve stock right now. Please try again.');
    }
    return Boolean(data);
  }

  async adjustStock(variantId: string, delta: number, ownerSellerId: string): Promise<number> {
    const supabase = getSupabaseAdmin();
    // Verify seller ownership explicitly before calling service-role RPC
    const { data: variant, error: vErr } = await supabase
      .from('product_variants')
      .select('id, product_id, product:products(seller_id)')
      .eq('id', variantId)
      .maybeSingle();

    if (vErr || !variant) throw Errors.notFound('Product variant not found');
    const prod = normalizeSingle(variant.product as { seller_id?: string } | { seller_id?: string }[]);
    if (!prod || prod.seller_id !== ownerSellerId) {
      throw Errors.forbidden('You do not own this product variant');
    }

    const { data, error } = await supabase.rpc('increment_stock', {
      p_variant_id: variantId,
      p_delta: Math.trunc(delta),
    });
    if (error) throw new Error(error.message);
    return Number(data ?? 0);
  }

  async getAvailableStock(variantId: string, excludeBuyerId?: string): Promise<number> {
    const supabase = getSupabaseAdmin();
    const { data: variant } = await supabase
      .from('product_variants')
      .select('stock')
      .eq('id', variantId)
      .maybeSingle();
    if (!variant) return 0;

    let query = supabase
      .from('inventory_reservations')
      .select('quantity')
      .eq('variant_id', variantId)
      .gt('expires_at', new Date().toISOString());

    if (excludeBuyerId) {
      query = query.neq('buyer_id', excludeBuyerId);
    }

    const { data: holds } = await query;
    const heldQty = (holds ?? []).reduce((acc, h) => acc + Number(h.quantity ?? 0), 0);
    return Math.max(0, Number(variant.stock ?? 0) - heldQty);
  }

  async cleanupExpiredHolds(): Promise<number> {
    const { data, error } = await getSupabaseAdmin().rpc('cleanup_expired_holds');
    if (error) throw new Error(error.message);
    return Number(data ?? 0);
  }
}

export class SupabaseOrderRepository implements IOrderRepository {
  async createAtomic(input: CreateOrderInput): Promise<string> {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc('create_order_with_items_v2', {
      p_buyer_id: input.buyerId,
      p_seller_id: input.sellerId,
      p_shipping_address: input.shippingAddress,
      p_subtotal: input.subtotal,
      p_commission: input.commission,
      p_total: input.total,
      p_order_items: input.items,
      p_payment_method: input.paymentMethod,
      p_payment_status: input.paymentStatus,
      p_order_status: input.orderStatus,
      p_razorpay_order_id: input.razorpayOrderId ?? null,
      p_razorpay_payment_id: input.razorpayPaymentId ?? null,
      p_utr_number: input.utrNumber ?? null,
      p_payment_confirmed_at: input.paymentConfirmedAt ?? null,
    });

    if (error) {
      if (error.message?.includes('Insufficient stock')) {
        throw Errors.conflict(error.message);
      }
      if (error.code === '23505') {
        throw Errors.conflict('Duplicate payment or UTR reference detected. This order may already exist.');
      }
      console.error('[OrderRepo] create_order_with_items_v2 error:', error.message);
      throw Errors.internal('Order creation failed');
    }
    return String(data);
  }

  async getById(orderId: string) {
    const { data, error } = await getSupabaseAdmin()
      .from('orders')
      .select('*')
      .eq('id', orderId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return (data as Record<string, unknown> | null) ?? null;
  }

  async updateStatus(orderId: string, status: OrderStatus, extra?: Record<string, unknown>) {
    const { error } = await getSupabaseAdmin()
      .from('orders')
      .update({ order_status: status, updated_at: new Date().toISOString(), ...(extra ?? {}) })
      .eq('id', orderId);
    if (error) throw new Error(error.message);
  }
}

export class SupabaseProductRepository implements IProductRepository {
  async listActive(params: { limit: number; offset: number; categoryId?: string; query?: string }) {
    const safeLimit = Math.min(100, Math.max(1, params.limit || 20));
    const safeOffset = Math.max(0, params.offset || 0);
    let q = getSupabaseAdmin()
      .from('products')
      .select('*, images:product_images(id, image_url, sort_order), variants:product_variants(id, size, color, stock, price_override), category:categories(id, name, slug)')
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .range(safeOffset, safeOffset + safeLimit - 1);

    if (params.categoryId) q = q.eq('category_id', params.categoryId);
    if (params.query) q = q.ilike('name', `%${params.query.trim()}%`);

    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return data ?? [];
  }

  async getById(id: string, includeInactive = false) {
    let q = getSupabaseAdmin()
      .from('products')
      .select('*, images:product_images(id, image_url, sort_order), variants:product_variants(id, size, color, stock, price_override), category:categories(id, name, slug)')
      .eq('id', id);

    if (!includeInactive) {
      q = q.eq('status', 'active');
    }

    const { data, error } = await q.maybeSingle();
    if (error) throw new Error(error.message);
    return data ?? null;
  }

  async listVariants(productId: string) {
    // Strictly READ-ONLY — never mutates DB!
    const { data, error } = await getSupabaseAdmin()
      .from('product_variants')
      .select('id, product_id, size, color, stock, price_override')
      .eq('product_id', productId);
    if (error) throw new Error(error.message);
    return data ?? [];
  }

  async deleteOrArchive(productId: string, sellerId: string): Promise<{ mode: 'deleted' | 'archived' }> {
    const supabase = getSupabaseAdmin();
    const { data: product } = await supabase
      .from('products')
      .select('id, seller_id')
      .eq('id', productId)
      .maybeSingle();

    if (!product) throw Errors.notFound('Product not found');
    if (product.seller_id !== sellerId) throw Errors.forbidden('You do not own this product');

    // Check order history BEFORE touching images!
    const { count: orderRefCount } = await supabase
      .from('order_items')
      .select('id', { count: 'exact', head: true })
      .eq('product_id', productId);

    // Clean cart_items referencing this product's variants (never non-existent product_id!)
    const { data: variants } = await supabase
      .from('product_variants')
      .select('id')
      .eq('product_id', productId);
    const variantIds = (variants ?? []).map((v) => v.id);
    if (variantIds.length > 0) {
      await supabase.from('cart_items').delete().in('variant_id', variantIds);
    }

    if ((orderRefCount ?? 0) > 0) {
      // Soft-delete preserves ALL images and historical order integrity
      const { error } = await supabase
        .from('products')
        .update({ status: 'inactive', updated_at: new Date().toISOString() })
        .eq('id', productId)
        .eq('seller_id', sellerId);
      if (error) throw new Error(error.message);
      return { mode: 'archived' };
    }

    // Safe hard delete: capture image paths first, delete DB rows, then clean storage
    const { data: imgs } = await supabase
      .from('product_images')
      .select('image_url')
      .eq('product_id', productId);

    const { error: delErr } = await supabase
      .from('products')
      .delete()
      .eq('id', productId)
      .eq('seller_id', sellerId);
    if (delErr) {
      // Fallback archive on unexpected FK constraint — images remain intact!
      await supabase
        .from('products')
        .update({ status: 'inactive', updated_at: new Date().toISOString() })
        .eq('id', productId)
        .eq('seller_id', sellerId);
      return { mode: 'archived' };
    }

    // Clean storage objects after DB row deletion succeeded
    const storagePaths = (imgs ?? [])
      .map((i) => {
        const marker = '/product-images/';
        const idx = i.image_url?.indexOf(marker) ?? -1;
        return idx >= 0 ? i.image_url.slice(idx + marker.length) : null;
      })
      .filter((p): p is string => Boolean(p));
    if (storagePaths.length > 0) {
      await supabase.storage.from('product-images').remove(storagePaths);
    }

    return { mode: 'deleted' };
  }
}

export class SupabaseSellerRepository implements ISellerRepository {
  async getCommissionRule(): Promise<CommissionRule> {
    const supabase = getSupabaseAdmin();
    // Canonical deterministic ordering: id DESC (matches checkout & SellerCommissionScreen!)
    const { data: setting, error } = await supabase
      .from('commission_settings')
      .select('commission_percent, commission_mode')
      .order('id', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      console.error('[SellerRepo] Failed to load commission_settings:', error.message);
      throw Errors.unavailable('Commission configuration is temporarily unavailable');
    }

    const mode = setting?.commission_mode === 'tiered' ? 'tiered' : 'flat';
    const flatPercent = setting?.commission_percent !== undefined ? Number(setting.commission_percent) : 5.0;

    let slabs: CommissionSlab[] = [];
    if (mode === 'tiered') {
      const { data: slabRows, error: slabErr } = await supabase
        .from('commission_slabs')
        .select('id, min_price, max_price, percent')
        .order('min_price', { ascending: true });
      if (slabErr) throw Errors.unavailable('Commission slabs are temporarily unavailable');
      slabs = (slabRows ?? []).map((s) => ({
        id: s.id,
        min_price: Number(s.min_price),
        max_price: s.max_price === null ? null : Number(s.max_price),
        percent: Number(s.percent),
      }));
    }

    return { mode, flatPercent, slabs };
  }

  async getSellerStatus(sellerId: string): Promise<string | null> {
    const { data } = await getSupabaseAdmin()
      .from('seller_profiles')
      .select('status')
      .eq('id', sellerId)
      .maybeSingle();
    return data?.status ?? null;
  }
}

export class SupabaseStorageProvider implements IStorageProvider {
  async upload(bucket: string, path: string, bytes: Uint8Array, contentType: string): Promise<string> {
    const { error } = await getSupabaseAdmin().storage
      .from(bucket)
      .upload(path, bytes, { contentType, upsert: false });
    if (error) {
      console.error('[Storage] Upload failed:', error.message);
      throw Errors.internal('Failed to store uploaded file');
    }
    return path;
  }

  async remove(bucket: string, path: string): Promise<void> {
    await getSupabaseAdmin().storage.from(bucket).remove([path]);
  }

  getPublicUrl(bucket: string, path: string): string {
    const { data } = getSupabaseAdmin().storage.from(bucket).getPublicUrl(path);
    return data.publicUrl;
  }

  async createSignedUrl(bucket: string, path: string, expiresInSeconds = 300): Promise<string> {
    const { data, error } = await getSupabaseAdmin().storage
      .from(bucket)
      .createSignedUrl(path, expiresInSeconds);
    if (error || !data?.signedUrl) {
      throw Errors.notFound('File could not be accessed');
    }
    return data.signedUrl;
  }

  async getUsageByBucket(): Promise<Array<{ bucketId: string; fileCount: number; totalBytes: number }>> {
    const { data, error } = await getSupabaseAdmin().rpc('get_storage_usage_by_bucket');
    if (error) {
      throw new Error(`Storage telemetry RPC unavailable: ${error.message}`);
    }
    return ((data ?? []) as Array<{ bucket_id: string; file_count: number; total_bytes: number }>).map((r) => ({
      bucketId: r.bucket_id,
      fileCount: Number(r.file_count ?? 0),
      totalBytes: Number(r.total_bytes ?? 0),
    }));
  }
}

export class SupabaseUserRepository implements IUserRepository {
  async getProfile(userId: string) {
    const { data } = await getSupabaseAdmin()
      .from('profiles')
      .select('id, role, is_blocked, full_name')
      .eq('id', userId)
      .maybeSingle();
    return data ?? null;
  }

  async getAddressForBuyer(addressId: string, buyerId: string) {
    const { data } = await getSupabaseAdmin()
      .from('addresses')
      .select('*')
      .eq('id', addressId)
      .eq('buyer_id', buyerId)
      .maybeSingle();
    return (data as Record<string, unknown> | null) ?? null;
  }
}

export class SupabaseDeliveryRepository implements IDeliveryRepository {
  async getAccountByProfile(profileId: string) {
    const { data } = await getSupabaseAdmin()
      .from('delivery_accounts')
      .select('id, account_status, is_blocked')
      .eq('profile_id', profileId)
      .maybeSingle();
    return data ?? null;
  }

  async assignPartner(orderId: string, partnerProfileId: string | null) {
    const supabase = getSupabaseAdmin();
    if (partnerProfileId) {
      const account = await this.getAccountByProfile(partnerProfileId);
      if (!account || account.is_blocked || account.account_status !== 'approved') {
        throw Errors.badRequest('Selected delivery partner is not approved or is blocked');
      }
    }
    const { error } = await supabase
      .from('orders')
      .update({
        delivery_partner_id: partnerProfileId,
        delivery_status: partnerProfileId ? 'assigned' : 'unassigned',
        updated_at: new Date().toISOString(),
      })
      .eq('id', orderId);
    if (error) throw new Error(error.message);
  }
}
