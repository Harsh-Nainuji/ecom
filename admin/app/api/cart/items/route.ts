import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/userAccess';
import { buildCorsHeaders } from '@/lib/http/cors';
import { toErrorResponse } from '@/lib/core/errors';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';

export async function OPTIONS(request: Request) {
  return new NextResponse(null, { status: 204, headers: buildCorsHeaders(request, 'GET, OPTIONS') });
}

export async function GET(request: Request) {
  const cors = buildCorsHeaders(request, 'GET, OPTIONS');
  try {
    // Strictly derives buyerId from verified JWT — fixes IDOR!
    const user = await requireUser(request);
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase
      .from('cart_items')
      .select(`
        id,
        quantity,
        variant_id,
        product_variant:product_variants(
          id,
          size,
          color,
          stock,
          price_override,
          product:products(
            id,
            name,
            price,
            status,
            seller_id,
            images:product_images(image_url, sort_order),
            seller:profiles!products_seller_id_fkey(full_name, seller_profiles(business_name))
          )
        )
      `)
      .eq('buyer_id', user.id)
      .order('created_at', { ascending: false });

    if (error) throw new Error(error.message);
    return NextResponse.json({ items: data ?? [] }, { headers: cors });
  } catch (err) {
    return toErrorResponse(err, cors);
  }
}
