/**
 * Centralized Server Environment Configuration.
 * All secret reads MUST happen here — never scatter process.env across routes/UI.
 * Never logs or exposes secret values in error messages.
 */

export function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL_ENV);
}

export function getSupabaseServerConfig() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

  if (!url) throw new Error('Missing SUPABASE_URL / NEXT_PUBLIC_SUPABASE_URL');
  if (!serviceRoleKey) throw new Error('Missing SUPABASE_SERVICE_ROLE_KEY');

  return { url, anonKey, serviceRoleKey };
}

export function getRazorpayConfig() {
  const keyId = process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || '';
  const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET || '';
  const isTestKey = keyId.startsWith('rzp_test_');

  return {
    keyId,
    keySecret,
    webhookSecret,
    isTestKey,
    isConfigured: Boolean(keyId && keySecret),
    isWebhookConfigured: Boolean(webhookSecret),
  };
}

export function getCloudflareAccessConfig() {
  const teamDomain = (process.env.CF_ACCESS_TEAM_DOMAIN || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const audience = process.env.CF_ACCESS_AUD || '';
  const originVerifySecret = process.env.ORIGIN_VERIFY_SECRET || '';
  const allowlist = (process.env.ADMIN_EMAIL_ALLOWLIST || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  return {
    teamDomain,
    audience,
    originVerifySecret,
    allowlist,
    isConfigured: Boolean(teamDomain && audience && allowlist.length > 0),
  };
}

export function getQuotaConfig() {
  const storageQuotaMb = Math.max(1, Number(process.env.STORAGE_QUOTA_MB) || 1024);
  const dbQuotaMb = Math.max(1, Number(process.env.DB_QUOTA_MB) || 500);
  return { storageQuotaMb, dbQuotaMb };
}

export function getAllowedCorsOrigins(): string[] {
  const raw = process.env.ALLOWED_CORS_ORIGINS || '';
  return raw
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

export function getBackendProvider(): 'supabase' {
  const provider = (process.env.BACKEND_PROVIDER || 'supabase').toLowerCase();
  if (provider !== 'supabase') {
    throw new Error(`Unsupported BACKEND_PROVIDER "${provider}". Register an adapter in lib/core/container.ts.`);
  }
  return 'supabase';
}

export function getCronSecret(): string {
  return process.env.CRON_SECRET || '';
}
