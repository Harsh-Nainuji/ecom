import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import type { VerifiedAdmin } from '@/lib/auth/adminAccess';

export async function recordAdminAudit(
  actor: VerifiedAdmin,
  action: string,
  targetType: string,
  targetId?: string | null,
  metadata?: Record<string, unknown>
): Promise<void> {
  try {
    const supabase = getSupabaseAdmin();
    await supabase.from('admin_audit_logs').insert({
      actor_email: actor.email,
      actor_sub: actor.sub,
      action,
      target_type: targetType,
      target_id: targetId ?? null,
      metadata: metadata ?? {},
    });
  } catch (err) {
    // Log without breaking caller only if audit table isn't migrated yet
    console.warn('[AuditLog] Failed to record admin action:', action, err instanceof Error ? err.message : err);
  }
}
