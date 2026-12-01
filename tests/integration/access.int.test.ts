/**
 * Integration: who can read what, through the same public key the browser uses.
 * Pen test findings this pins down: any signed-in account could read every patient, and the
 * migrations table was readable and writable without signing in at all.
 */
import { randomBytes } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEMO_CLINIC_ID, supabaseAdmin } from "@/lib/supabase/admin";

const TABLES = ["calls", "patients", "transcript_turns", "call_extractions", "appointments", "callbacks", "call_events", "clinics"];
let admin: SupabaseClient;
let outsiderId = "";
const outsider = { email: `outsider-${randomBytes(4).toString("hex")}@sheba-ai.demo`, password: `Pw-${randomBytes(12).toString("base64url")}` };

const publicClient = () =>
  createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });

async function signedIn(email: string, password: string) {
  const client = publicClient();
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return client;
}

beforeAll(async () => {
  process.loadEnvFile(".env.local");
  admin = supabaseAdmin();
  const { data, error } = await admin.auth.admin.createUser({ ...outsider, email_confirm: true });
  if (error) throw error;
  outsiderId = data.user.id;
});

afterAll(async () => {
  if (outsiderId) await admin.auth.admin.deleteUser(outsiderId);
});

describe("data access", () => {
  it("gives anonymous visitors nothing", async () => {
    const anon = publicClient();
    for (const table of TABLES) {
      const { data } = await anon.from(table).select("*").limit(1);
      expect(data ?? [], table).toHaveLength(0);
    }
  });

  it("gives a signed-in account that is not on the staff list nothing", async () => {
    const client = await signedIn(outsider.email, outsider.password);
    for (const table of TABLES) {
      const { data } = await client.from(table).select("*").limit(1);
      expect(data ?? [], table).toHaveLength(0);
    }
    const { data: files } = await client.storage.from("recordings").list("calls", { limit: 1 });
    expect(files ?? []).toHaveLength(0);
  });

  it("lets staff read call data and change only a callback's status", async () => {
    // Make sure there is a call to read, even in a fresh database.
    const { data: probe } = await admin.from("calls").insert({ clinic_id: DEMO_CLINIC_ID, voice_model: "access-test" }).select("id").single();
    const staff = await signedIn(process.env.REVIEWER_EMAIL!, process.env.REVIEWER_PASSWORD!);
    const { data: calls } = await staff.from("calls").select("id").eq("id", probe!.id);
    expect(calls?.length).toBe(1);
    await admin.from("calls").delete().eq("id", probe!.id);

    const { data: callback } = await admin.from("callbacks").select("id, reason, status").limit(1).maybeSingle();
    if (callback) {
      const reasonChange = await staff.from("callbacks").update({ reason: "tampered" }).eq("id", callback.id);
      expect(reasonChange.error).not.toBeNull();
      const statusChange = await staff.from("callbacks").update({ status: callback.status }).eq("id", callback.id);
      expect(statusChange.error).toBeNull();
      const { data: after } = await admin.from("callbacks").select("reason").eq("id", callback.id).single();
      expect(after?.reason).toBe(callback.reason);
    }
  });

  it("keeps the migrations table out of the public API", async () => {
    const anon = publicClient();
    const read = await anon.from("schema_migrations").select("*");
    expect(read.data ?? []).toHaveLength(0);
    const write = await anon.from("schema_migrations").insert({ name: "zz_probe" });
    expect(write.error).not.toBeNull();
    await admin.from("schema_migrations").delete().eq("name", "zz_probe");
  });

  it("only accepts audio of a sensible size into the recordings bucket", async () => {
    const { data: bucket } = await admin.storage.getBucket("recordings");
    expect(bucket?.public).toBe(false);
    expect(bucket?.file_size_limit).toBeLessThanOrEqual(15 * 1024 * 1024);
    expect(bucket?.allowed_mime_types?.sort()).toEqual(["audio/mp4", "audio/webm"]);
  });
});
