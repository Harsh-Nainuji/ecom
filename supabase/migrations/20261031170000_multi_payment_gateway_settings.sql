-- Migration: Multi-Gateway Settings (Razorpay, PhonePe, Paytm, Direct UPI QR)
DO $$
BEGIN
  -- Gateway mode: 'razorpay' | 'phonepe' | 'paytm' | 'upi_qr'
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'system_settings' AND column_name = 'active_gateway_mode') THEN
    ALTER TABLE public.system_settings ADD COLUMN active_gateway_mode text NOT NULL DEFAULT 'razorpay';
  END IF;

  -- PhonePe Business API credentials
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'system_settings' AND column_name = 'phonepe_merchant_id') THEN
    ALTER TABLE public.system_settings ADD COLUMN phonepe_merchant_id text;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'system_settings' AND column_name = 'phonepe_salt_key') THEN
    ALTER TABLE public.system_settings ADD COLUMN phonepe_salt_key text;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'system_settings' AND column_name = 'phonepe_salt_index') THEN
    ALTER TABLE public.system_settings ADD COLUMN phonepe_salt_index text DEFAULT '1';
  END IF;

  -- Paytm Business API credentials
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'system_settings' AND column_name = 'paytm_merchant_id') THEN
    ALTER TABLE public.system_settings ADD COLUMN paytm_merchant_id text;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'system_settings' AND column_name = 'paytm_merchant_key') THEN
    ALTER TABLE public.system_settings ADD COLUMN paytm_merchant_key text;
  END IF;

  -- Direct UPI QR Code details
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'system_settings' AND column_name = 'admin_upi_id') THEN
    ALTER TABLE public.system_settings ADD COLUMN admin_upi_id text;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'system_settings' AND column_name = 'admin_upi_name') THEN
    ALTER TABLE public.system_settings ADD COLUMN admin_upi_name text;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'system_settings' AND column_name = 'admin_qr_image_url') THEN
    ALTER TABLE public.system_settings ADD COLUMN admin_qr_image_url text;
  END IF;

  -- Ensure orders table has utr_number column
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'orders' AND column_name = 'utr_number') THEN
    ALTER TABLE public.orders ADD COLUMN utr_number text;
  END IF;
END $$;

