import { NextResponse } from 'next/server';
import { buildCorsHeaders } from '@/lib/http/cors';
import { getActiveGatewayConfig } from '@/lib/core/services/orderService';

/**
 * Public non-secret payment gateway configuration endpoint.
 * NEVER exposes razorpay secret, phonepe salt, paytm key, or bank account details.
 */
export async function OPTIONS(request: Request) {
  return new NextResponse(null, { status: 204, headers: buildCorsHeaders(request, 'GET, OPTIONS') });
}

export async function GET(request: Request) {
  const cors = buildCorsHeaders(request, 'GET, OPTIONS');
  try {
    const cfg = await getActiveGatewayConfig();
    return NextResponse.json(cfg, { headers: cors });
  } catch (err) {
    console.error('[PaymentConfig] Failed to load config:', err instanceof Error ? err.message : err);
    return NextResponse.json(
      {
        activeGatewayMode: 'razorpay',
        isGatewayOperational: false,
        isGatewaySupported: true,
        adminUpiId: '',
        adminUpiName: 'FabZone',
        adminQrImageUrl: '',
        razorpayKeyId: process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || '',
      },
      { status: 503, headers: cors }
    );
  }
}
