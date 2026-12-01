/**
 * Creates (or resets) the portal login for reviewers.  npm run portal:user
 * Reads REVIEWER_EMAIL / REVIEWER_PASSWORD from .env.local; generates a password on first run and
 * stores it there. The password is never printed - copy it from .env.local into your submission.
 */
import { randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

process.loadEnvFile(".env.local");
const email = process.env.REVIEWER_EMAIL ?? "demo@sheba-ai.demo";
let password = process.env.REVIEWER_PASSWORD;
if (!password) {
  password = `Bv-${randomBytes(9).toString("base64url")}`;
  appendFileSync(".env.local", `${process.env.REVIEWER_EMAIL ? "" : `REVIEWER_EMAIL=${email}\n`}REVIEWER_PASSWORD=${password}\n`);
  console.log("generated a reviewer password and saved it to .env.local");
}

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const { data: list, error: listError } = await admin.auth.admin.listUsers({ perPage: 200 });
if (listError) throw listError;
const existing = list.users.find((u) => u.email === email);
const result = existing
  ? await admin.auth.admin.updateUserById(existing.id, { password, email_confirm: true })
  : await admin.auth.admin.createUser({ email, password, email_confirm: true });
if (result.error) throw result.error;
// Signing in is not enough to read patient data: the account must also be on the staff list.
const userId = existing?.id ?? result.data.user.id;
const { data: clinic } = await admin.from("clinics").select("id").limit(1).single();
const staff = await admin.from("staff").upsert({ user_id: userId, clinic_id: clinic.id });
if (staff.error) throw staff.error;
console.log(`${existing ? "updated" : "created"} portal user ${email} (password is in .env.local as REVIEWER_PASSWORD)`);

// Prove the login works with the public key, exactly as the portal will use it.
const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
const signIn = await anon.auth.signInWithPassword({ email, password });
if (signIn.error) throw signIn.error;
const { count } = await anon.from("clinics").select("*", { count: "exact", head: true });
console.log(`sign-in ok; signed-in staff can read ${count} clinic row(s)`);
