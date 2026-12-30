import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { Errors } from '@/lib/core/errors';

export type UserRole = 'buyer' | 'seller' | 'delivery' | 'admin';

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: UserRole;
  isBlocked: boolean;
  sellerStatus?: string | null;
  deliveryAccountStatus?: string | null;
}

/**
 * Extracts and cryptographically verifies the Supabase Bearer JWT from an incoming request.
 * Never trusts buyerId/sellerId/role supplied in request query/body.
 */
export async function requireUser(
  request: Request,
  options?: {
    allowedRoles?: UserRole[];
    requireApprovedSeller?: boolean;
    requireApprovedDelivery?: boolean;
  }
): Promise<AuthenticatedUser> {
  const authHeader = request.headers.get('authorization') || request.headers.get('Authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1]) {
    throw Errors.unauthorized('Missing Bearer authentication token');
  }

  const token = match[1].trim();
  const supabase = getSupabaseAdmin();

  const { data: userData, error: userError } = await supabase.auth.getUser(token);
  if (userError || !userData?.user) {
    throw Errors.unauthorized('Invalid or expired authentication token');
  }

  const userId = userData.user.id;
  const email = userData.user.email || '';

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id, role, is_blocked')
    .eq('id', userId)
    .maybeSingle();

  if (profileError || !profile) {
    throw Errors.forbidden('User profile not found');
  }

  if (profile.is_blocked) {
    throw Errors.forbidden('Your account has been suspended');
  }

  const role = (profile.role || 'buyer') as UserRole;
  if (options?.allowedRoles && !options.allowedRoles.includes(role)) {
    throw Errors.forbidden('Insufficient role permissions');
  }

  let sellerStatus: string | null = null;
  if (role === 'seller' || options?.requireApprovedSeller) {
    const { data: sp } = await supabase
      .from('seller_profiles')
      .select('status')
      .eq('id', userId)
      .maybeSingle();
    sellerStatus = sp?.status ?? null;
    if (options?.requireApprovedSeller && sellerStatus !== 'approved') {
      throw Errors.forbidden('Seller account must be approved before performing this action');
    }
  }

  let deliveryAccountStatus: string | null = null;
  if (role === 'delivery' || options?.requireApprovedDelivery) {
    const { data: da } = await supabase
      .from('delivery_accounts')
      .select('account_status, is_blocked')
      .eq('profile_id', userId)
      .maybeSingle();
    deliveryAccountStatus = da?.account_status ?? null;
    if (options?.requireApprovedDelivery) {
      if (da?.is_blocked || deliveryAccountStatus !== 'approved') {
        throw Errors.forbidden('Delivery partner account must be approved');
      }
    }
  }

  return {
    id: userId,
    email,
    role,
    isBlocked: Boolean(profile.is_blocked),
    sellerStatus,
    deliveryAccountStatus,
  };
}
