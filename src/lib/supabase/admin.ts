import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let cached: SupabaseClient | undefined;

/**
 * Server-side client using the secret key, which bypasses RLS. Only route handlers and scripts
 * import this; the key has no NEXT_PUBLIC_ prefix, so Next.js never ships it to the browser.
 */
export function supabaseAdmin(): SupabaseClient {
  if (cached) return cached;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase is not configured (NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)");
  cached = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return cached;
}

/** The demo runs a single clinic; its id is fixed by supabase/seed.sql. */
export const DEMO_CLINIC_ID = "11111111-1111-4111-8111-111111111111";
