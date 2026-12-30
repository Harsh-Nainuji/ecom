import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/userAccess';
import { buildCorsHeaders } from '@/lib/http/cors';
import { toErrorResponse } from '@/lib/core/errors';
import { getContainer } from '@/lib/core/container';
import { calculateCommission, resolveCommissionRate } from '@/lib/core/pricing';

export async function OPTIONS(request: Request) {
  return new NextResponse(null, { status: 204, headers: buildCorsHeaders(request, 'GET, OPTIONS') });
}

/**
 * Single authoritative commission rule & quote endpoint for Sellers.
 * Matches checkout order calculation to the paisa (id DESC, min <= unitPrice < max, flatPercent fallback).
 */
export async function GET(request: Request) {
  const cors = buildCorsHeaders(request, 'GET, OPTIONS');
  try {
    await requireUser(request, { allowedRoles: ['seller', 'admin'] });
    const rule = await getContainer().sellers.getCommissionRule();

    const { searchParams } = new URL(request.url);
    const samplePriceRaw = searchParams.get('samplePrice');
    let quote: {
      unitPrice: number;
      rate: number;
      platformFee: number;
      sellerPayout: number;
    } | null = null;

    if (samplePriceRaw !== null && samplePriceRaw.trim() !== '') {
      const unitPrice = Math.max(0, Number(samplePriceRaw) || 0);
      const calc = calculateCommission([{ unitPrice, quantity: 1 }], rule);
      quote = {
        unitPrice,
        rate: resolveCommissionRate(unitPrice, rule),
        platformFee: calc.commission,
        sellerPayout: calc.sellerPayout,
      };
    }

    return NextResponse.json(
      {
        mode: rule.mode,
        commissionPercent: rule.flatPercent,
        slabs: rule.slabs,
        quote,
      },
      { headers: cors }
    );
  } catch (err) {
    return toErrorResponse(err, cors);
  }
}
