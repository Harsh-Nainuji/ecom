import { getAllowedCorsOrigins, isProductionRuntime } from '@/lib/config/env';

/**
 * Builds strict CORS headers from ALLOWED_CORS_ORIGINS env allowlist.
 * Never returns Access-Control-Allow-Origin: * in production unless explicitly requested.
 * Note: Native mobile apps (React Native) do not enforce CORS; browsers/web clients do.
 */
export function buildCorsHeaders(request: Request, methods = 'GET, POST, PATCH, DELETE, OPTIONS'): Record<string, string> {
  const origin = request.headers.get('origin') || '';
  const allowlist = getAllowedCorsOrigins();

  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': methods,
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With',
    'Vary': 'Origin',
  };

  if (origin) {
    const isAllowed =
      allowlist.includes(origin.replace(/\/+$/, '')) ||
      (!isProductionRuntime() && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin));

    if (isAllowed) {
      headers['Access-Control-Allow-Origin'] = origin;
      headers['Access-Control-Allow-Credentials'] = 'true';
    }
  }

  return headers;
}
