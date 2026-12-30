-- =============================================================================
-- Migration 2: Payments, Inventory Integrity, State Machine & Audit Log
-- Resolves: C-06, C-07, C-10, C-11, H-03, H-04 (otp_hash), M-11
-- NOTE: Forward-only & preserves all existing financial/order rows.
-- =============================================================================

-- 1. Add 'upi_qr' to payment_method_type enum (fixes runtime crash on UPI QR orders!)
ALTER TYPE public.payment_method_type ADD VALUE IF NOT EXISTS 'upi_qr';

-- 2. Extend orders with lifecycle, refund & stock-restoration idempotency columns
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS stock_restored_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_reason text,
  ADD COLUMN IF NOT EXISTS payment_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS razorpay_refund_id text,
  ADD COLUMN IF NOT EXISTS refund_status text CHECK (refund_status IS NULL OR refund_status IN ('none', 'pending', 'processed', 'failed')),
  ADD COLUMN IF NOT EXISTS refund_amount numeric(12,2) CHECK (refund_amount IS NULL OR refund_amount >= 0);

-- 3. Extend payouts with reversal support (never silently delete financial records!)
ALTER TABLE public.payouts
  ADD COLUMN IF NOT EXISTS reversed_at timestamptz,
  ADD COLUMN IF NOT EXISTS reversal_reason text;

DO $$
DECLARE
  v_constraint text;
BEGIN
  SELECT conname INTO v_constraint
  FROM pg_constraint
  WHERE conrelid = 'public.payouts'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%status%';
  IF v_constraint IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.payouts DROP CONSTRAINT %I', v_constraint);
  END IF;
END $$;

ALTER TABLE public.payouts
  ADD CONSTRAINT payouts_status_check CHECK (status IN ('pending', 'paid', 'reversed'));

-- 4. Add otp_hash column to delivery_otps (transition safely without breaking existing rows)
ALTER TABLE public.delivery_otps
  ADD COLUMN IF NOT EXISTS otp_hash varchar(128),
  ADD COLUMN IF NOT EXISTS otp_salt varchar(64);
ALTER TABLE public.delivery_otps
  ALTER COLUMN otp_code DROP NOT NULL;

-- 5. Payment Attempts Recovery Table (guarantees no charged customer lacks a recoverable record)
CREATE TABLE IF NOT EXISTS public.payment_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  address_id uuid REFERENCES public.addresses(id) ON DELETE SET NULL,
  gateway text NOT NULL CHECK (gateway IN ('razorpay', 'upi_qr', 'cod')),
  gateway_order_id text UNIQUE,
  gateway_payment_id text UNIQUE,
  amount_paise bigint NOT NULL CHECK (amount_paise >= 0),
  currency text NOT NULL DEFAULT 'INR',
  status text NOT NULL DEFAULT 'created' CHECK (status IN ('created', 'captured', 'verified', 'failed', 'expired', 'refunded')),
  cart_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  order_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  failure_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.payment_attempts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Buyers read own payment attempts" ON public.payment_attempts;
CREATE POLICY "Buyers read own payment attempts"
  ON public.payment_attempts FOR SELECT
  TO authenticated
  USING (buyer_id = auth.uid());

-- 6. Admin Audit Log (records verified Cloudflare Access admin identity)
CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_email text NOT NULL,
  actor_sub text,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;
-- Service-role only (no client access)

-- 7. Uniqueness & data-integrity constraints (partial unique indexes avoid NULL collisions)
CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_utr_number
  ON public.orders (utr_number)
  WHERE utr_number IS NOT NULL AND length(trim(utr_number)) > 0;

CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_razorpay_payment_seller
  ON public.orders (razorpay_payment_id, seller_id)
  WHERE razorpay_payment_id IS NOT NULL;

-- Safe non-negative / range checks (using NOT VALID so existing rows never block deploy; validate separately)
ALTER TABLE public.product_variants DROP CONSTRAINT IF EXISTS chk_variants_price_override_nonneg;
ALTER TABLE public.product_variants ADD CONSTRAINT chk_variants_price_override_nonneg
  CHECK (price_override IS NULL OR price_override >= 0) NOT VALID;

ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS chk_orders_amounts_nonneg;
ALTER TABLE public.orders ADD CONSTRAINT chk_orders_amounts_nonneg
  CHECK (subtotal_amount >= 0 AND commission_amount >= 0 AND total_amount >= 0) NOT VALID;

ALTER TABLE public.order_items DROP CONSTRAINT IF EXISTS chk_order_items_amounts_nonneg;
ALTER TABLE public.order_items ADD CONSTRAINT chk_order_items_amounts_nonneg
  CHECK (unit_price >= 0 AND total_price >= 0) NOT VALID;

ALTER TABLE public.payouts DROP CONSTRAINT IF EXISTS chk_payouts_amount_nonneg;
ALTER TABLE public.payouts ADD CONSTRAINT chk_payouts_amount_nonneg
  CHECK (amount >= 0) NOT VALID;

ALTER TABLE public.commission_settings DROP CONSTRAINT IF EXISTS chk_commission_percent_range;
ALTER TABLE public.commission_settings ADD CONSTRAINT chk_commission_percent_range
  CHECK (commission_percent >= 0 AND commission_percent <= 100) NOT VALID;

ALTER TABLE public.system_settings DROP CONSTRAINT IF EXISTS chk_active_gateway_mode;
ALTER TABLE public.system_settings ADD CONSTRAINT chk_active_gateway_mode
  CHECK (active_gateway_mode IN ('razorpay', 'phonepe', 'paytm', 'upi_qr')) NOT VALID;

-- 8. Replace create_order_with_items with safe, deadlock-free, multi-seller-safe overload
-- NOTE: Old 9-arg signature remains revoked from public/anon/authenticated; backend calls 12-arg v2.
CREATE OR REPLACE FUNCTION public.create_order_with_items_v2(
  p_buyer_id uuid,
  p_seller_id uuid,
  p_shipping_address jsonb,
  p_subtotal numeric,
  p_commission numeric,
  p_total numeric,
  p_order_items jsonb,
  p_payment_method public.payment_method_type,
  p_payment_status public.payment_status,
  p_order_status public.order_status,
  p_razorpay_order_id text DEFAULT NULL,
  p_razorpay_payment_id text DEFAULT NULL,
  p_utr_number text DEFAULT NULL,
  p_payment_confirmed_at timestamptz DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order_id uuid;
  v_item jsonb;
  v_variant_id uuid;
  v_product_id uuid;
  v_quantity int;
  v_unit_price numeric;
  v_total_price numeric;
  v_current_stock int;
  v_variant_ids uuid[] := '{}';
BEGIN
  IF p_subtotal < 0 OR p_commission < 0 OR p_total < 0 THEN
    RAISE EXCEPTION 'Order amounts cannot be negative';
  END IF;

  -- Lock & validate variants in deterministic UUID order (prevents deadlocks!)
  FOR v_item IN
    SELECT value FROM jsonb_array_elements(p_order_items) AS t(value)
    ORDER BY (value->>'variant_id')::uuid ASC
  LOOP
    v_variant_id := (v_item->>'variant_id')::uuid;
    v_quantity := (v_item->>'quantity')::int;

    IF v_quantity IS NULL OR v_quantity <= 0 THEN
      RAISE EXCEPTION 'Invalid quantity for variant %', v_variant_id;
    END IF;

    SELECT pv.stock INTO v_current_stock
    FROM public.product_variants pv
    WHERE pv.id = v_variant_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Product variant % not found', v_variant_id;
    END IF;

    IF v_current_stock < v_quantity THEN
      RAISE EXCEPTION 'Insufficient stock for variant % (available: %, requested: %)',
        v_variant_id, v_current_stock, v_quantity;
    END IF;

    UPDATE public.product_variants
    SET stock = stock - v_quantity
    WHERE id = v_variant_id;

    v_variant_ids := array_append(v_variant_ids, v_variant_id);
  END LOOP;

  -- Create isolated order row with EXPLICIT payment/order status
  INSERT INTO public.orders (
    buyer_id,
    seller_id,
    shipping_address,
    subtotal_amount,
    commission_amount,
    total_amount,
    payment_method,
    payment_status,
    order_status,
    delivery_status,
    razorpay_order_id,
    razorpay_payment_id,
    utr_number,
    payment_confirmed_at,
    payment_verified_at
  )
  VALUES (
    p_buyer_id,
    p_seller_id,
    p_shipping_address,
    p_subtotal,
    p_commission,
    p_total,
    p_payment_method,
    p_payment_status,
    p_order_status,
    'unassigned',
    p_razorpay_order_id,
    p_razorpay_payment_id,
    NULLIF(trim(COALESCE(p_utr_number, '')), ''),
    p_payment_confirmed_at,
    CASE WHEN p_payment_status = 'paid' THEN COALESCE(p_payment_confirmed_at, now()) ELSE NULL END
  )
  RETURNING id INTO v_order_id;

  -- Insert order items
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_order_items) AS t(value)
  LOOP
    v_product_id := (v_item->>'product_id')::uuid;
    v_variant_id := (v_item->>'variant_id')::uuid;
    v_quantity := (v_item->>'quantity')::int;
    v_unit_price := (v_item->>'unit_price')::numeric;
    v_total_price := (v_item->>'total_price')::numeric;

    INSERT INTO public.order_items (
      order_id, product_id, variant_id, quantity, unit_price, total_price
    ) VALUES (
      v_order_id, v_product_id, v_variant_id, v_quantity, v_unit_price, v_total_price
    );
  END LOOP;

  -- Multi-seller safe cleanup: delete ONLY this seller's variants from cart & reservations!
  IF array_length(v_variant_ids, 1) > 0 THEN
    DELETE FROM public.cart_items
    WHERE buyer_id = p_buyer_id AND variant_id = ANY(v_variant_ids);

    DELETE FROM public.inventory_reservations
    WHERE buyer_id = p_buyer_id AND variant_id = ANY(v_variant_ids);
  END IF;

  RETURN v_order_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_order_with_items_v2(uuid, uuid, jsonb, numeric, numeric, numeric, jsonb, public.payment_method_type, public.payment_status, public.order_status, text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_order_with_items_v2(uuid, uuid, jsonb, numeric, numeric, numeric, jsonb, public.payment_method_type, public.payment_status, public.order_status, text, text, text, timestamptz) TO service_role;

-- 9. Fix payout creation trigger: ONLY create payouts when payment_status = 'paid' AND NOT cancelled
CREATE OR REPLACE FUNCTION public.handle_order_payment_confirmed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.payment_status = 'paid'
     AND NEW.order_status <> 'cancelled'
     AND (
       TG_OP = 'INSERT'
       OR OLD.payment_status IS DISTINCT FROM 'paid'
     ) THEN
    INSERT INTO public.payouts (seller_id, order_id, amount, status)
    VALUES (
      NEW.seller_id,
      NEW.id,
      GREATEST(0, COALESCE(NEW.subtotal_amount, 0) - COALESCE(NEW.commission_amount, 0)),
      'pending'
    )
    ON CONFLICT (order_id) DO NOTHING;
  END IF;

  -- Reverse pending payout automatically on cancellation or refund
  IF TG_OP = 'UPDATE'
     AND (
       (NEW.order_status = 'cancelled' AND OLD.order_status IS DISTINCT FROM 'cancelled')
       OR (NEW.payment_status = 'refunded' AND OLD.payment_status IS DISTINCT FROM 'refunded')
     ) THEN
    UPDATE public.payouts
    SET status = 'reversed',
        reversed_at = now(),
        reversal_reason = CASE
          WHEN NEW.payment_status = 'refunded' THEN 'Order refunded'
          ELSE 'Order cancelled'
        END
    WHERE order_id = NEW.id
      AND status = 'pending';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_order_payment_confirmed ON public.orders;
CREATE TRIGGER trg_order_payment_confirmed
  AFTER INSERT OR UPDATE OF payment_status, order_status ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_order_payment_confirmed();

-- 10. Fix stock restoration trigger: restore EXACTLY ONCE (prevents infinite toggle inflation!)
CREATE OR REPLACE FUNCTION public.handle_cancelled_order_stock()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.order_status = 'cancelled'
     AND OLD.order_status IS DISTINCT FROM 'cancelled'
     AND OLD.stock_restored_at IS NULL THEN
    UPDATE public.product_variants pv
    SET stock = pv.stock + oi.quantity
    FROM public.order_items oi
    WHERE oi.order_id = NEW.id
      AND oi.variant_id = pv.id;

    UPDATE public.orders
    SET stock_restored_at = now(),
        cancelled_at = COALESCE(cancelled_at, now())
    WHERE id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_restore_cancelled_stock ON public.orders;
CREATE TRIGGER trg_restore_cancelled_stock
  AFTER UPDATE OF order_status ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_cancelled_order_stock();

-- 11. Disable old plaintext OTP auto-trigger (backend DeliveryService generates CSPRNG hashed OTP)
DROP TRIGGER IF EXISTS trg_generate_delivery_otp ON public.orders;

-- 12. Atomic inventory reservation helper (returns boolean whether full qty was reserved)
CREATE OR REPLACE FUNCTION public.reserve_variant_stock(
  p_buyer_id uuid,
  p_variant_id uuid,
  p_quantity int,
  p_ttl_minutes int DEFAULT 15
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_stock int;
  v_reserved int;
BEGIN
  IF p_quantity <= 0 THEN
    RETURN false;
  END IF;

  SELECT stock INTO v_stock
  FROM public.product_variants
  WHERE id = p_variant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  -- Sum OTHER buyers' active holds
  SELECT COALESCE(SUM(quantity), 0) INTO v_reserved
  FROM public.inventory_reservations
  WHERE variant_id = p_variant_id
    AND buyer_id <> p_buyer_id
    AND expires_at > now();

  IF (v_stock - v_reserved) < p_quantity THEN
    RETURN false;
  END IF;

  -- Replace buyer's own prior hold for this variant (prevents duplicate stacking on retry!)
  DELETE FROM public.inventory_reservations
  WHERE buyer_id = p_buyer_id AND variant_id = p_variant_id;

  INSERT INTO public.inventory_reservations (buyer_id, variant_id, quantity, expires_at)
  VALUES (p_buyer_id, p_variant_id, p_quantity, now() + make_interval(mins => p_ttl_minutes));

  RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.reserve_variant_stock(uuid, uuid, int, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_variant_stock(uuid, uuid, int, int) TO service_role;

-- 13. Cleanup RPC for cron jobs
CREATE OR REPLACE FUNCTION public.cleanup_expired_holds()
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted int;
BEGIN
  DELETE FROM public.inventory_reservations WHERE expires_at <= now();
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  DELETE FROM public.delivery_otps WHERE expires_at <= now() - interval '7 days';
  RETURN v_deleted;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.cleanup_expired_holds() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_holds() TO service_role;
