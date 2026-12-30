import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/userAccess';
import { buildCorsHeaders } from '@/lib/http/cors';
import { Errors, toErrorResponse } from '@/lib/core/errors';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { getContainer } from '@/lib/core/container';

export async function OPTIONS(request: Request) {
  return new NextResponse(null, { status: 204, headers: buildCorsHeaders(request, 'POST, OPTIONS') });
}

/**
 * Unified server-side account deletion (replaces contradictory client-side delete flows).
 * - Blocks deletion if user has active non-completed/non-cancelled orders.
 * - Cleans cart, wishlist, addresses, notifications token.
 * - Deletes auth.users account cleanly so user cannot simply log back in and recreate profile!
 */
export async function POST(request: Request) {
  const cors = buildCorsHeaders(request, 'POST, OPTIONS');
  try {
    const user = await requireUser(request);
    if (user.role === 'admin') {
      throw Errors.forbidden('Admin accounts cannot be self-deleted via mobile API');
    }

    const supabase = getSupabaseAdmin();

    const { count: activeOrders } = await supabase
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .or(`buyer_id.eq.${user.id},seller_id.eq.${user.id}`)
      .in('order_status', ['pending', 'paid', 'packed', 'shipped', 'out_for_delivery']);

    if ((activeOrders ?? 0) > 0) {
      throw Errors.conflict(
        `You have ${activeOrders} active order(s). Please complete or cancel them before deleting your account.`
      );
    }

    // Record completion audit row first, then remove personal data
    await supabase.from('cart_items').delete().eq('buyer_id', user.id);
    await supabase.from('wishlists').delete().eq('buyer_id', user.id);
    await supabase.from('addresses').delete().eq('buyer_id', user.id);
    await supabase
      .from('profiles')
      .update({
        full_name: 'Deleted User',
        phone: null,
        avatar_url: null,
        push_token: null,
        is_blocked: true,
        updated_at: new Date().toISOString(),
      })
      .eq('id', user.id);

    await getContainer().auth.deleteUser(user.id);

    return NextResponse.json({ success: true }, { headers: cors });
  } catch (err) {
    return toErrorResponse(err, cors);
  }
}
