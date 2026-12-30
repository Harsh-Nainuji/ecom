import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/userAccess';
import { buildCorsHeaders } from '@/lib/http/cors';
import { Errors, toErrorResponse } from '@/lib/core/errors';
import { getContainer } from '@/lib/core/container';

export async function OPTIONS(request: Request) {
  return new NextResponse(null, { status: 204, headers: buildCorsHeaders(request, 'POST, OPTIONS') });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const cors = buildCorsHeaders(request, 'POST, OPTIONS');
  try {
    const user = await requireUser(request, { allowedRoles: ['seller'], requireApprovedSeller: true });
    const { id: variantId } = await context.params;
    const body = await request.json().catch(() => null);
    const delta = Math.trunc(Number((body as any)?.delta));

    if (!Number.isFinite(delta) || delta === 0 || Math.abs(delta) > 10000) {
      throw Errors.badRequest('Stock delta must be a non-zero integer between -10000 and 10000');
    }

    const newStock = await getContainer().inventory.adjustStock(variantId, delta, user.id);
    return NextResponse.json({ variantId, stock: newStock }, { headers: cors });
  } catch (err) {
    return toErrorResponse(err, cors);
  }
}
