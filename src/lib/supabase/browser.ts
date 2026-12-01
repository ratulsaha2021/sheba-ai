import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let cached: SupabaseClient | undefined;

/**
 * Browser client for the staff portal. It uses the publishable key, which is safe to ship: every
 * table has row-level security, so it can read data only after a staff member has signed in.
 */
export function supabaseBrowser(): SupabaseClient {
  cached ??= createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
  return cached;
}
