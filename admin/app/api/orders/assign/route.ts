import { NextResponse } from 'next/server';
import { requireAdminRequest } from '@/lib/auth/adminAccess';
import { buildCorsHeaders } from '@/lib/http/cors';
import { Errors, toErrorResponse } from '@/lib/core/errors';
import { getContainer } from '@/lib/core/container';
import { recordAdminAudit } from '@/lib/core/auditLog';

export async function OPTIONS(request: Request) {
  return new NextResponse(null, { status: 204, headers: buildCorsHeaders(request, 'POST, OPTIONS') });
}

export async function POST(request: Request) {
  const cors = buildCorsHeaders(request, 'POST, OPTIONS');
  try {
    const admin = await requireAdminRequest(request);
    const body = await request.json().catch(() => null);
    const orderId = String((body as any)?.orderId || '').trim();
    const partnerIdRaw = (body as any)?.partnerId;
    const partnerId = partnerIdRaw ? String(partnerIdRaw).trim() : null;

    if (!orderId) {
      throw Errors.badRequest('orderId is required');
    }

    await getContainer().delivery.assignPartner(orderId, partnerId);
    await recordAdminAudit(admin, 'order.assign_delivery', 'order', orderId, { partnerId });

    return NextResponse.json({ success: true }, { headers: cors });
  } catch (err) {
    return toErrorResponse(err, cors);
  }
}
