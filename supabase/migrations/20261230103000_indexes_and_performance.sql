-- =============================================================================
-- Migration 4: Performance Indexes & Duplicate Index Cleanup
-- Resolves: M-12 (FK indexes, composite query indexes, duplicate indexes)
-- =============================================================================

-- Drop exact duplicate / redundant indexes
DROP INDEX IF EXISTS public.idx_webhook_events_event_id;
DROP INDEX IF EXISTS public.idx_cart_items_buyer_id;

-- Missing FK indexes
CREATE INDEX IF NOT EXISTS idx_products_category_id ON public.products (category_id);
CREATE INDEX IF NOT EXISTS idx_product_images_product_id ON public.product_images (product_id);
CREATE INDEX IF NOT EXISTS idx_order_items_product_id ON public.order_items (product_id);
CREATE INDEX IF NOT EXISTS idx_orders_cash_collected_by ON public.orders (cash_collected_by);
CREATE INDEX IF NOT EXISTS idx_reviews_order_id ON public.reviews (order_id);
CREATE INDEX IF NOT EXISTS idx_reviews_buyer_id ON public.reviews (buyer_id);
CREATE INDEX IF NOT EXISTS idx_wishlists_product_id ON public.wishlists (product_id);
CREATE INDEX IF NOT EXISTS idx_cart_items_variant_id ON public.cart_items (variant_id);
CREATE INDEX IF NOT EXISTS idx_commission_settings_updated_by ON public.commission_settings (updated_by);
CREATE INDEX IF NOT EXISTS idx_sponsored_listings_created_by ON public.sponsored_listings (created_by);
CREATE INDEX IF NOT EXISTS idx_payouts_marked_by_admin ON public.payouts (marked_by_admin);
CREATE INDEX IF NOT EXISTS idx_account_deletion_requests_user_id ON public.account_deletion_requests (user_id);

-- Missing composite & query-path indexes
CREATE INDEX IF NOT EXISTS idx_orders_placed_at_desc ON public.orders (placed_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_seller_placed ON public.orders (seller_id, placed_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_buyer_placed ON public.orders (buyer_id, placed_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_razorpay_order_id ON public.orders (razorpay_order_id) WHERE razorpay_order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_payment_method_status ON public.orders (payment_method, payment_status);
CREATE INDEX IF NOT EXISTS idx_orders_status_delivery ON public.orders (order_status, delivery_status);
CREATE INDEX IF NOT EXISTS idx_products_category_status ON public.products (category_id, status);
CREATE INDEX IF NOT EXISTS idx_products_status_sponsored ON public.products (status, sponsored_until);
CREATE INDEX IF NOT EXISTS idx_product_images_product_sort ON public.product_images (product_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_home_banners_active_order ON public.home_banners (active, display_order);
CREATE INDEX IF NOT EXISTS idx_categories_display_order ON public.categories (display_order);
CREATE INDEX IF NOT EXISTS idx_categories_slug ON public.categories (slug);
CREATE INDEX IF NOT EXISTS idx_commission_settings_updated_at ON public.commission_settings (updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_commission_slabs_range ON public.commission_slabs (min_price, max_price);
CREATE INDEX IF NOT EXISTS idx_inventory_reservations_variant_exp ON public.inventory_reservations (variant_id, expires_at);
CREATE INDEX IF NOT EXISTS idx_payouts_seller_status ON public.payouts (seller_id, status);
CREATE INDEX IF NOT EXISTS idx_delivery_otps_expires_at ON public.delivery_otps (expires_at);
CREATE INDEX IF NOT EXISTS idx_seller_profiles_status ON public.seller_profiles (status);
CREATE INDEX IF NOT EXISTS idx_delivery_accounts_status ON public.delivery_accounts (account_status);
CREATE INDEX IF NOT EXISTS idx_deletion_requests_status ON public.account_deletion_requests (status);
CREATE INDEX IF NOT EXISTS idx_payment_attempts_buyer_created ON public.payment_attempts (buyer_id, created_at DESC);
