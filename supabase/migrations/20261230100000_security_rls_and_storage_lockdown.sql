-- =============================================================================
-- Migration 1: Security, RLS, RPC & Storage Lockdown (Forward-Only, Zero Loss)
-- Resolves: C-02, C-04, C-05, H-04 (RLS part), M-12 (search_path)
-- NOTE: Existing data is 100% preserved. Test on STAGING before production.
-- =============================================================================

-- 1. Fix search_path on SECURITY DEFINER trigger function
CREATE OR REPLACE FUNCTION public.handle_new_delivery_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.role = 'delivery' THEN
    INSERT INTO public.delivery_accounts (profile_id, account_status, status)
    VALUES (NEW.id, 'pending', 'unassigned')
    ON CONFLICT (profile_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

-- 2. Column-guard trigger on public.profiles (prevents self-escalation to admin / unblocking)
CREATE OR REPLACE FUNCTION public.guard_profile_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_setting('role', true) <> 'service_role'
     AND auth.role() <> 'service_role' THEN
    IF NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'Cannot modify role directly';
    END IF;
    IF NEW.is_blocked IS DISTINCT FROM OLD.is_blocked THEN
      RAISE EXCEPTION 'Cannot modify is_blocked directly';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_profile_privileged_columns ON public.profiles;
CREATE TRIGGER trg_guard_profile_privileged_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_profile_privileged_columns();

-- Restrict client INSERT role to non-admin roles only, disallow direct DELETE
DROP POLICY IF EXISTS "Users manage their own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users read own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users insert own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users update own profile" ON public.profiles;

CREATE POLICY "Users read own profile"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (id = auth.uid() OR public.is_admin());

CREATE POLICY "Users insert own profile"
  ON public.profiles FOR INSERT
  TO authenticated
  WITH CHECK (
    id = auth.uid()
    AND role IN ('buyer', 'seller', 'delivery')
    AND is_blocked = false
  );

CREATE POLICY "Users update own profile"
  ON public.profiles FOR UPDATE
  TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- 3. Column-guard trigger on public.seller_profiles (prevents self-approval / KYC bypass)
CREATE OR REPLACE FUNCTION public.guard_seller_profile_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_setting('role', true) <> 'service_role'
     AND auth.role() <> 'service_role' THEN
    IF TG_OP = 'INSERT' THEN
      NEW.status := 'pending';
      NEW.rejected_reason := NULL;
    ELSIF TG_OP = 'UPDATE' THEN
      IF NEW.status IS DISTINCT FROM OLD.status THEN
        RAISE EXCEPTION 'Cannot modify seller approval status directly';
      END IF;
      IF NEW.rejected_reason IS DISTINCT FROM OLD.rejected_reason THEN
        RAISE EXCEPTION 'Cannot modify rejected_reason directly';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_seller_profile_privileged_columns ON public.seller_profiles;
CREATE TRIGGER trg_guard_seller_profile_privileged_columns
  BEFORE INSERT OR UPDATE ON public.seller_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_seller_profile_privileged_columns();

-- 4. Lock down public.orders against direct client financial/status tampering
CREATE OR REPLACE FUNCTION public.guard_order_client_mutations()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_setting('role', true) <> 'service_role'
     AND auth.role() <> 'service_role' THEN
    -- Immutable financial & ownership columns for ALL non-service_role actors
    IF NEW.buyer_id IS DISTINCT FROM OLD.buyer_id
       OR NEW.seller_id IS DISTINCT FROM OLD.seller_id
       OR NEW.subtotal_amount IS DISTINCT FROM OLD.subtotal_amount
       OR NEW.commission_amount IS DISTINCT FROM OLD.commission_amount
       OR NEW.total_amount IS DISTINCT FROM OLD.total_amount
       OR NEW.payment_status IS DISTINCT FROM OLD.payment_status
       OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
       OR NEW.payment_confirmed_at IS DISTINCT FROM OLD.payment_confirmed_at
       OR NEW.razorpay_order_id IS DISTINCT FROM OLD.razorpay_order_id
       OR NEW.razorpay_payment_id IS DISTINCT FROM OLD.razorpay_payment_id
       OR NEW.utr_number IS DISTINCT FROM OLD.utr_number
       OR NEW.delivery_partner_id IS DISTINCT FROM OLD.delivery_partner_id THEN
      RAISE EXCEPTION 'Protected order fields can only be modified by the backend service';
    END IF;

    -- Prevent non-service actors from directly marking orders paid or delivered
    IF NEW.order_status IS DISTINCT FROM OLD.order_status
       AND NEW.order_status IN ('paid', 'delivered') THEN
      RAISE EXCEPTION 'Order status % requires server-side verification', NEW.order_status;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_order_client_mutations ON public.orders;
CREATE TRIGGER trg_guard_order_client_mutations
  BEFORE UPDATE ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_order_client_mutations();

-- Disallow direct client INSERT into public.orders (all order creation MUST go through backend API)
DROP POLICY IF EXISTS "Buyers place or cancel their orders" ON public.orders;
DROP POLICY IF EXISTS "Buyers read their orders" ON public.orders;
DROP POLICY IF EXISTS "Buyers cancel pending orders" ON public.orders;

CREATE POLICY "Buyers read their orders"
  ON public.orders FOR SELECT
  TO authenticated
  USING (buyer_id = auth.uid() OR seller_id = auth.uid() OR delivery_partner_id = auth.uid() OR public.is_admin());

CREATE POLICY "Buyers cancel pending orders"
  ON public.orders FOR UPDATE
  TO authenticated
  USING (buyer_id = auth.uid() AND order_status IN ('pending', 'paid'))
  WITH CHECK (buyer_id = auth.uid() AND order_status = 'cancelled');

-- 5. Lock down public.order_items (remove forged seller inserts)
DROP POLICY IF EXISTS "Sellers insert order items for their orders" ON public.order_items;

-- 6. Lock down public.product_images (remove permissive USING(true) policies)
DROP POLICY IF EXISTS "Authenticated product_images manage" ON public.product_images;
DROP POLICY IF EXISTS "Allow sellers to manage product_images" ON public.product_images;
DROP POLICY IF EXISTS "Anyone can read product images" ON public.product_images;
DROP POLICY IF EXISTS "Sellers manage own product images" ON public.product_images;

CREATE POLICY "Anyone can read active product images"
  ON public.product_images FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.products p
      WHERE p.id = product_images.product_id
        AND (p.status = 'active' OR p.seller_id = auth.uid() OR public.is_admin())
    )
  );

CREATE POLICY "Sellers manage own product images"
  ON public.product_images FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.products p
      WHERE p.id = product_images.product_id
        AND (p.seller_id = auth.uid() OR public.is_admin())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.products p
      WHERE p.id = product_images.product_id
        AND (p.seller_id = auth.uid() OR public.is_admin())
    )
  );

-- 7. Lock down public.products (protect commission_rate & sponsored_until; require approved seller)
CREATE OR REPLACE FUNCTION public.guard_product_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_setting('role', true) <> 'service_role'
     AND auth.role() <> 'service_role' THEN
    IF TG_OP = 'INSERT' THEN
      NEW.commission_rate := 0;
      NEW.sponsored_until := NULL;
    ELSIF TG_OP = 'UPDATE' THEN
      IF NEW.commission_rate IS DISTINCT FROM OLD.commission_rate
         OR NEW.sponsored_until IS DISTINCT FROM OLD.sponsored_until THEN
        RAISE EXCEPTION 'Cannot modify commission_rate or sponsored_until directly';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_product_privileged_columns ON public.products;
CREATE TRIGGER trg_guard_product_privileged_columns
  BEFORE INSERT OR UPDATE ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_product_privileged_columns();

-- 8. Lock down public.categories (remove anon FOR ALL USING(true)!)
DROP POLICY IF EXISTS "Full access categories" ON public.categories;
DROP POLICY IF EXISTS "Public read categories" ON public.categories;
DROP POLICY IF EXISTS "Admins manage categories" ON public.categories;

CREATE POLICY "Public read categories"
  ON public.categories FOR SELECT
  USING (true);

CREATE POLICY "Admins manage categories"
  ON public.categories FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 9. Lock down public.delivery_partners (remove anon write & public phone leak!)
DROP POLICY IF EXISTS "Service role full access delivery_partners" ON public.delivery_partners;
DROP POLICY IF EXISTS "Public read delivery_partners" ON public.delivery_partners;
DROP POLICY IF EXISTS "Admins manage delivery_partners" ON public.delivery_partners;

CREATE POLICY "Admins manage delivery_partners"
  ON public.delivery_partners FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 10. Lock down public.delivery_otps (drivers must NEVER read or mutate plaintext OTP!)
DROP POLICY IF EXISTS "Delivery partners read OTP" ON public.delivery_otps;
DROP POLICY IF EXISTS "Delivery partners update OTP state" ON public.delivery_otps;

-- 11. Lock down public.reviews (prevent forging verified reviews or unreporting)
DROP POLICY IF EXISTS "Buyers manage their reviews" ON public.reviews;
CREATE POLICY "Buyers insert own verified order review"
  ON public.reviews FOR INSERT
  TO authenticated
  WITH CHECK (
    buyer_id = auth.uid()
    AND is_reported = false
    AND EXISTS (
      SELECT 1 FROM public.orders o
      JOIN public.order_items oi ON oi.order_id = o.id
      WHERE o.id = reviews.order_id
        AND o.buyer_id = auth.uid()
        AND o.order_status = 'delivered'
        AND oi.product_id = reviews.product_id
    )
  );

CREATE POLICY "Buyers read reviews"
  ON public.reviews FOR SELECT
  USING (true);

-- 12. Lock down public.account_deletion_requests
DROP POLICY IF EXISTS "Users can create deletion request" ON public.account_deletion_requests;
CREATE POLICY "Users can create deletion request"
  ON public.account_deletion_requests FOR INSERT
  TO authenticated
  WITH CHECK (user_id = auth.uid() AND status = 'pending');

DROP POLICY IF EXISTS "Users can view own deletion request" ON public.account_deletion_requests;
CREATE POLICY "Users can view own deletion request"
  ON public.account_deletion_requests FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());

-- 13. Ensure RLS enabled on webhook_events
ALTER TABLE public.webhook_events ENABLE ROW LEVEL SECURITY;

-- 14. Restrict SECURITY DEFINER RPC permissions strictly to service_role
REVOKE EXECUTE ON FUNCTION public.create_order_with_items(uuid, uuid, jsonb, numeric, numeric, numeric, jsonb, text, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.increment_stock(uuid, int) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.get_database_size_bytes() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_order_with_items(uuid, uuid, jsonb, numeric, numeric, numeric, jsonb, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.increment_stock(uuid, int) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_database_size_bytes() TO service_role;

-- 15. Lock down Storage Buckets (make sensitive buckets PRIVATE, remove anon uploads!)
UPDATE storage.buckets SET public = false WHERE id IN ('payout-receipts', 'delivery-proofs');

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('kyc-docs', 'kyc-docs', false, 10485760, ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 10485760;

-- Remove overly permissive storage policies
DROP POLICY IF EXISTS "Authenticated users can upload product-images" ON storage.objects;
DROP POLICY IF EXISTS "Sellers can delete product-images" ON storage.objects;
DROP POLICY IF EXISTS "Admins upload payout receipts" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users upload delivery proofs" ON storage.objects;
DROP POLICY IF EXISTS "Public read payout receipts" ON storage.objects;
DROP POLICY IF EXISTS "Public read delivery proofs" ON storage.objects;

-- Private buckets are accessed solely via backend service_role + time-limited signed URLs.
-- Product images public read stays, uploads go through validated backend UploadService (service_role).
DROP POLICY IF EXISTS "Service role manages private buckets" ON storage.objects;
CREATE POLICY "Service role manages private buckets"
  ON storage.objects FOR ALL
  TO service_role
  USING (bucket_id IN ('payout-receipts', 'delivery-proofs', 'kyc-docs', 'product-images', 'home-banners'))
  WITH CHECK (bucket_id IN ('payout-receipts', 'delivery-proofs', 'kyc-docs', 'product-images', 'home-banners'));
