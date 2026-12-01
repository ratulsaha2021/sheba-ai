/**
 * Applies supabase/migrations/*.sql (once each, tracked in schema_migrations) and optionally the seed.
 *   npm run db:migrate        -> migrations only
 *   npm run db:seed           -> migrations, then supabase/seed.sql if the clinic table is empty
 * Reads SUPABASE_DB_PASSWORD and NEXT_PUBLIC_SUPABASE_URL from .env.local.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";

process.loadEnvFile(".env.local");

const password = process.env.SUPABASE_DB_PASSWORD;
const ref = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").hostname.split(".")[0];
if (!password || !ref) {
  console.error("Set SUPABASE_DB_PASSWORD and NEXT_PUBLIC_SUPABASE_URL in .env.local");
  process.exit(1);
}

const region = process.env.SUPABASE_DB_REGION ?? "ap-southeast-1";
// The direct host is IPv6-only on the free plan, so fall back to the IPv4 session pooler.
const targets = [
  { host: `db.${ref}.supabase.co`, user: "postgres" },
  { host: `aws-0-${region}.pooler.supabase.com`, user: `postgres.${ref}` },
  { host: `aws-1-${region}.pooler.supabase.com`, user: `postgres.${ref}` },
];

async function connect() {
  for (const target of targets) {
    const client = new pg.Client({
      ...target,
      port: 5432,
      database: "postgres",
      password,
      ssl: { rejectUnauthorized: false },
      connectionTimeoutMillis: 10_000,
    });
    try {
      await client.connect();
      console.log(`connected via ${target.host}`);
      return client;
    } catch (err) {
      console.log(`  ${target.host}: ${err.message}`);
      await client.end().catch(() => {});
    }
  }
  throw new Error("Could not connect to the database");
}

const withSeed = process.argv.includes("--seed");
const client = await connect();
try {
  await client.query(
    "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())",
  );
  // Bookkeeping must never be reachable through the public Data API.
  await client.query("alter table schema_migrations enable row level security");
  await client.query("revoke all on schema_migrations from anon, authenticated");
  const done = new Set((await client.query("select name from schema_migrations")).rows.map((r) => r.name));

  const dir = path.join("supabase", "migrations");
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(file)) {
      console.log(`skip    ${file}`);
      continue;
    }
    await client.query("begin");
    try {
      await client.query(readFileSync(path.join(dir, file), "utf8"));
      await client.query("insert into schema_migrations (name) values ($1)", [file]);
      await client.query("commit");
      console.log(`applied ${file}`);
    } catch (err) {
      await client.query("rollback");
      throw new Error(`${file}: ${err.message}`);
    }
  }

  if (withSeed) {
    const { rows } = await client.query("select count(*)::int as n from clinics");
    if (rows[0].n > 0) {
      console.log("seed skipped: clinics already has rows");
    } else {
      await client.query("begin");
      try {
        await client.query(readFileSync(path.join("supabase", "seed.sql"), "utf8"));
        await client.query("commit");
        console.log("seed applied");
      } catch (err) {
        await client.query("rollback");
        throw new Error(`seed.sql: ${err.message}`);
      }
    }
  }
} finally {
  await client.end();
}
