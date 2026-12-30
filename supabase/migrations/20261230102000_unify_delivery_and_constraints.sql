-- =============================================================================
-- Migration 3: Unify Delivery Accounts, Constraints & updated_at Triggers
-- Resolves: H-05 (schema part), M-12 (updated_at, package_name, constraints)
-- =============================================================================

-- 1. Extend delivery_accounts to become the unified delivery partner table
ALTER TABLE public.delivery_accounts
  ADD COLUMN IF NOT EXISTS full_name text,
  ADD COLUMN IF NOT EXISTS email text,
  ADD COLUMN IF NOT EXISTS vehicle_type text,
  ADD COLUMN IF NOT EXISTS is_blocked boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- 2. Safely backfill delivery_partners rows into delivery_accounts where missing
INSERT INTO public.delivery_accounts (full_name, phone, vehicle_type, account_status, status, created_at)
SELECT
  dp.name,
  dp.phone,
  dp.vehicle_type,
  CASE
    WHEN dp.status = 'inactive' THEN 'suspended'::public.delivery_account_status
    ELSE 'approved'::public.delivery_account_status
  END,
  'unassigned'::public.delivery_state,
  COALESCE(dp.created_at, now())
FROM public.delivery_partners dp
WHERE NOT EXISTS (
  SELECT 1 FROM public.delivery_accounts da
  WHERE da.phone = dp.phone AND da.phone IS NOT NULL
);

-- 3. Ensure sponsored_listings has package_name & sponsorship_fee
ALTER TABLE public.sponsored_listings
  ADD COLUMN IF NOT EXISTS package_name text NOT NULL DEFAULT 'Featured',
  ADD COLUMN IF NOT EXISTS sponsorship_fee numeric(12,2) NOT NULL DEFAULT 0 CHECK (sponsorship_fee >= 0);

-- 4. Reusable updated_at trigger
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'profiles', 'seller_profiles', 'delivery_accounts', 'categories',
    'products', 'cart_items', 'orders', 'commission_settings',
    'home_banners', 'system_settings', 'payment_attempts'
  ]
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = v_table AND column_name = 'updated_at'
    ) THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_set_updated_at_%I ON public.%I', v_table, v_table);
      EXECUTE format(
        'CREATE TRIGGER trg_set_updated_at_%I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at()',
        v_table, v_table
      );
    END IF;
  END LOOP;
END $$;

-- 5. Storage size calculation RPC (accurate recursive sum across storage.objects metadata!)
CREATE OR REPLACE FUNCTION public.get_storage_usage_by_bucket()
RETURNS TABLE(bucket_id text, file_count bigint, total_bytes bigint)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, storage
AS $$
  SELECT
    o.bucket_id,
    COUNT(*)::bigint AS file_count,
    COALESCE(SUM(COALESCE((o.metadata->>'size')::bigint, 0)), 0)::bigint AS total_bytes
  FROM storage.objects o
  GROUP BY o.bucket_id
  ORDER BY o.bucket_id;
$$;

REVOKE EXECUTE ON FUNCTION public.get_storage_usage_by_bucket() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_storage_usage_by_bucket() TO service_role;

-- 6. Safe helper for admin Buyers/Sellers listing with email from auth.users (bypasses listUsers 1000 cap!)
CREATE OR REPLACE FUNCTION public.admin_list_user_emails(p_user_ids uuid[])
RETURNS TABLE(id uuid, email text)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT u.id, u.email::text
  FROM auth.users u
  WHERE u.id = ANY(p_user_ids);
$$;

REVOKE EXECUTE ON FUNCTION public.admin_list_user_emails(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_user_emails(uuid[]) TO service_role;
