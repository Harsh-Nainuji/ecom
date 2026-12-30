import { NextResponse } from 'next/server';
import { buildCorsHeaders } from '@/lib/http/cors';
import { getContainer } from '@/lib/core/container';
import { Errors, toErrorResponse } from '@/lib/core/errors';

export async function OPTIONS(request: Request) {
  return new NextResponse(null, { status: 204, headers: buildCorsHeaders(request, 'GET, OPTIONS') });
}

export async function GET(request: Request) {
  const cors = buildCorsHeaders(request, 'GET, OPTIONS');
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id')?.trim();
    const products = getContainer().products;

    if (id) {
      // Strictly active products only on public endpoint
      const product = await products.getById(id, false);
      if (!product) {
        throw Errors.notFound('Product not found');
      }
      return NextResponse.json({ product }, { headers: cors });
    }

    const rawLimit = Number.parseInt(searchParams.get('limit') || '20', 10);
    const rawOffset = Number.parseInt(searchParams.get('offset') || '0', 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, rawLimit)) : 20;
    const offset = Number.isFinite(rawOffset) ? Math.max(0, rawOffset) : 0;
    const categoryId = searchParams.get('categoryId')?.trim() || undefined;
    const query = searchParams.get('q')?.trim() || undefined;

    const list = await products.listActive({ limit, offset, categoryId, query });
    return NextResponse.json({ products: list }, { headers: cors });
  } catch (err) {
    return toErrorResponse(err, cors);
  }
}
