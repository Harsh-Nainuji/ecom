-- =============================================================================
-- Migration 5: Deprecate Plaintext Gateway Secrets in system_settings
-- Resolves: H-12
-- IMPORTANT: Run ONLY AFTER moving live Razorpay secrets into Vercel env vars!
-- =============================================================================

UPDATE public.system_settings
SET
  razorpay_live_key_secret = NULL,
  phonepe_salt_key = NULL,
  paytm_merchant_key = NULL,
  updated_at = now()
WHERE id = 1;

COMMENT ON COLUMN public.system_settings.razorpay_live_key_secret IS 'DEPRECATED — use RAZORPAY_KEY_SECRET server env var only. Never store secrets in DB.';
COMMENT ON COLUMN public.system_settings.phonepe_salt_key IS 'DEPRECATED — PhonePe not implemented; use server env vars when integrated.';
COMMENT ON COLUMN public.system_settings.paytm_merchant_key IS 'DEPRECATED — Paytm not implemented; use server env vars when integrated.';
