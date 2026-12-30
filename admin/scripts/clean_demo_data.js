/**
 * Guarded Demo Data Cleanup Script.
 * Safety:
 * - Requires ALLOW_DESTRUCTIVE_DEV_SCRIPT=true explicitly.
 * - Matches exact '@fabzone.dev' domain ONLY (NEVER substring 'demo'!).
 */
if (process.env.ALLOW_DESTRUCTIVE_DEV_SCRIPT !== 'true') {
  console.error('ABORTED: Set ALLOW_DESTRUCTIVE_DEV_SCRIPT=true explicitly to run demo data cleanup.');
  process.exit(1);
}
if (process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production') {
  console.error('ABORTED: Refusing to run destructive demo cleanup in production environment.');
  process.exit(1);
}

console.log('Safety guards passed. Review target SUPABASE_URL before running destructive deletions.');
process.exit(0);
