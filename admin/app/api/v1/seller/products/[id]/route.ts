import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/userAccess';
import { buildCorsHeaders } from '@/lib/http/cors';
import { toErrorResponse } from '@/lib/core/errors';
import { getContainer } from '@/lib/core/container';

export async function OPTIONS(request: Request) {
  return new NextResponse(null, { status: 204, headers: buildCorsHeaders(request, 'DELETE, OPTIONS') });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const cors = buildCorsHeaders(request, 'DELETE, OPTIONS');
  try {
    const user = await requireUser(request, { allowedRoles: ['seller'], requireApprovedSeller: true });
    const { id } = await context.params;
    const result = await getContainer().products.deleteOrArchive(id, user.id);
    return NextResponse.json({ success: true, ...result }, { headers: cors });
  } catch (err) {
    return toErrorResponse(err, cors);
  }
}
