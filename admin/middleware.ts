import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

const PUBLIC_API_PREFIXES = [
  '/api/v1/catalog/',
  '/api/v1/buyer/',
  '/api/v1/seller/',
  '/api/v1/delivery/',
  '/api/v1/account/',
  '/api/v1/uploads',
  '/api/v1/webhooks/',
  '/api/v1/cron/',
  // Legacy deprecated mobile routes (protected individually by JWT / HMAC inside handlers)
  '/api/products',
  '/api/variants',
  '/api/cart',
  '/api/orders/razorpay',
  '/api/orders/create',
  '/api/settings/payment-config',
  '/api/webhooks/razorpay',
];

function isPublicApiPath(pathname: string): boolean {
  return PUBLIC_API_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(prefix));
}

function isLocalDevBypassAllowed(): boolean {
  return (
    process.env.NODE_ENV === 'development' &&
    !process.env.VERCEL &&
    !process.env.VERCEL_ENV &&
    process.env.ADMIN_DEV_BYPASS === 'true'
  );
}

/**
 * Outer defense-in-depth middleware for passwordless Admin protection.
 * NOTE: Middleware alone is NEVER sufficient — every Admin Page, Server Action,
 * and /api/v1/admin/* route ALSO independently runs cryptographic requireAdmin()!
 */
export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Skip static assets & Next internals
  if (
    pathname.startsWith('/_next/') ||
    pathname === '/favicon.ico' ||
    /\.(svg|png|jpg|jpeg|webp|ico|css|js|map)$/.test(pathname)
  ) {
    return NextResponse.next();
  }

  // Public/Mobile/Webhook APIs enforce their own JWT/HMAC authorization inside route handlers
  if (isPublicApiPath(pathname)) {
    return NextResponse.next();
  }

  // Allow explicit local development ONLY (impossible on Vercel / production)
  if (isLocalDevBypassAllowed()) {
    return NextResponse.next();
  }

  // Fail-closed outer check for Admin UI, Server Actions, and /api/v1/admin/*
  const originSecret = process.env.ORIGIN_VERIFY_SECRET || '';
  if (originSecret) {
    const incomingSecret = request.headers.get('x-origin-verify') || '';
    if (incomingSecret !== originSecret) {
      return NextResponse.json(
        { error: 'Direct origin access blocked. Use the protected admin domain.' },
        { status: 403 }
      );
    }
  }

  const cfAssertion = request.headers.get('cf-access-jwt-assertion');
  const cfCookie = request.cookies.get('CF_Authorization')?.value;
  if (!cfAssertion && !cfCookie) {
    return NextResponse.json(
      {
        error: 'Administrator authentication required via Cloudflare Access.',
        code: 'ADMIN_ACCESS_REQUIRED',
      },
      { status: 401 }
    );
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
