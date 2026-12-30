import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/userAccess';
import { buildCorsHeaders } from '@/lib/http/cors';
import { Errors, toErrorResponse } from '@/lib/core/errors';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';

export async function OPTIONS(request: Request) {
  return new NextResponse(null, { status: 204, headers: buildCorsHeaders(request, 'POST, DELETE, OPTIONS') });
}

export async function POST(request: Request) {
  const cors = buildCorsHeaders(request, 'POST, DELETE, OPTIONS');
  try {
    const user = await requireUser(request);
    const body = await request.json().catch(() => null);
    const variantId = String((body as any)?.variantId || '').trim();
    const quantity = Math.floor(Number((body as any)?.quantity ?? 1));

    if (!variantId) {
      throw Errors.badRequest('variantId is required');
    }
    if (!Number.isFinite(quantity) || quantity < 0 || quantity > 999) {
      throw Errors.badRequest('Quantity must be between 0 and 999');
    }

    const supabase = getSupabaseAdmin();

    if (quantity === 0) {
      await supabase.from('cart_items').delete().eq('buyer_id', user.id).eq('variant_id', variantId);
      return NextResponse.json({ success: true, quantity: 0 }, { headers: cors });
    }

    // Verify variant exists and belongs to an active product (NEVER fabricate fake variants!)
    const { data: variant } = await supabase
      .from('product_variants')
      .select('id, stock, product:products(status)')
      .eq('id', variantId)
      .maybeSingle();

    const prod = Array.isArray(variant?.product) ? variant.product[0] : variant?.product;
    if (!variant || (prod as any)?.status !== 'active') {
      throw Errors.notFound('Product variant is unavailable');
    }
    if (quantity > Number(variant.stock ?? 0)) {
      throw Errors.conflict(`Only ${variant.stock} left in stock`);
    }

    const { error } = await supabase
      .from('cart_items')
      .upsert(
        { buyer_id: user.id, variant_id: variantId, quantity, updated_at: new Date().toISOString() },
        { onConflict: 'buyer_id,variant_id' }
      );

    if (error) throw new Error(error.message);
    return NextResponse.json({ success: true, variantId, quantity }, { headers: cors });
  } catch (err) {
    return toErrorResponse(err, cors);
  }
}

export async function DELETE(request: Request) {
  const cors = buildCorsHeaders(request, 'POST, DELETE, OPTIONS');
  try {
    const user = await requireUser(request);
    const { searchParams } = new URL(request.url);
    const variantId = searchParams.get('variantId')?.trim();
    const supabase = getSupabaseAdmin();

    if (variantId) {
      await supabase.from('cart_items').delete().eq('buyer_id', user.id).eq('variant_id', variantId);
    } else {
      await supabase.from('cart_items').delete().eq('buyer_id', user.id);
    }

    return NextResponse.json({ success: true }, { headers: cors });
  } catch (err) {
    return toErrorResponse(err, cors);
  }
}
