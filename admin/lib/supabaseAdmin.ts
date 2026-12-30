import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseServerConfig } from '@/lib/config/env';

if (typeof window !== 'undefined') {
  throw new Error('supabaseAdmin MUST NEVER be imported in browser/client code.');
}

let supabaseAdminInstance: SupabaseClient | null = null;

/**
 * Lazy server-only Supabase Service Role client.
 * Callers MUST authenticate & authorize the actor before calling privileged queries.
 */
export function getSupabaseAdmin(): SupabaseClient {
  if (!supabaseAdminInstance) {
    const { url, serviceRoleKey } = getSupabaseServerConfig();
    supabaseAdminInstance = createClient(url, serviceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return supabaseAdminInstance;
}
