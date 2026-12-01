import { SupabaseCallStore } from "@/lib/calls/supabase-store";
import { SupabaseRepo } from "@/lib/clinic/supabase-repo";
import { DEMO_CLINIC_ID, supabaseAdmin } from "@/lib/supabase/admin";

/**
 * The one place route handlers get their storage from. Tests mock this module, so no route test
 * needs a database.
 */
export function getRepo() {
  return new SupabaseRepo(supabaseAdmin(), DEMO_CLINIC_ID);
}

export function getCallStore() {
  return new SupabaseCallStore(supabaseAdmin(), DEMO_CLINIC_ID);
}
