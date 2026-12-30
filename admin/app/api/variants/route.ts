import { NextResponse } from 'next/server';
import { buildCorsHeaders } from '@/lib/http/cors';
import { getContainer } from '@/lib/core/container';
import { Errors, toErrorResponse } from '@/lib/core/errors';

/**
 * Strictly READ-ONLY variants endpoint (removed legacy side-effect INSERT of junk stock:10 variants!).
 */
export async function OPTIONS(request: Request) {
  return new NextResponse(null, { status: 204, headers: buildCorsHeaders(request, 'GET, OPTIONS') });
}

export async function GET(request: Request) {
  const cors = buildCorsHeaders(request, 'GET, OPTIONS');
  try {
    const { searchParams } = new URL(request.url);
    const productId = searchParams.get('productId')?.trim();
    if (!productId) {
      throw Errors.badRequest('productId query parameter is required');
    }

    const variants = await getContainer().products.listVariants(productId);
    return NextResponse.json({ variants }, { headers: cors });
  } catch (err) {
    return toErrorResponse(err, cors);
  }
}
