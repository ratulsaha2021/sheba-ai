/**
 * Captures the README screenshots from a running deployment.
 *   node scripts/screenshots.mjs [baseUrl]      (default: production)
 * Signs in with the reviewer login from .env.local. Rows for calls that were not made by the
 * synthetic test caller are hidden, so no real person's name or number appears in the images.
 */
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import puppeteer from "puppeteer-core";

process.loadEnvFile(".env.local");
const BASE = process.argv[2] ?? "https://sheba-ai-voice.vercel.app";
const OUT = path.join("docs", "screenshots");
mkdirSync(OUT, { recursive: true });
/** Numbers used only by the synthetic caller in tests/e2e/scenarios.mjs. */
const TEST_NUMBERS = ["01711-234567", "01911-345678"];

const executablePath = [
  process.env.E2E_BROWSER,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/google-chrome",
].find((p) => p && existsSync(p));

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
// The richest synthetic call: a booking with a recording, re-checked against audio if possible.
const { data: calls } = await db
  .from("calls")
  .select("id, status, duration_s, audio_verified, patients!inner(phone_e164)")
  .eq("patients.phone_e164", "+8801711234567")
  .in("status", ["booked"])
  .not("recording_path", "is", null)
  .order("started_at", { ascending: false })
  .limit(10);
const showcase = calls?.sort((a, b) => Number(b.audio_verified) - Number(a.audio_verified) || (b.duration_s ?? 0) - (a.duration_s ?? 0))[0];
if (!showcase) throw new Error("No synthetic booking call to show");

const browser = await puppeteer.launch({ executablePath, headless: true });
const page = await browser.newPage();
const shot = async (name, width, height, fullPage = false) => {
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  await new Promise((r) => setTimeout(r, 1200));
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage });
  console.log(`saved docs/screenshots/${name}.png`);
};

// Landing page: the hero on desktop and phone, and the Bangla version.
await page.setViewport({ width: 1440, height: 900 });
await page.goto(BASE, { waitUntil: "networkidle2" });
await page.evaluate(() => localStorage.setItem("sheba.lang", "en"));
await page.reload({ waitUntil: "networkidle2" });
await shot("landing-hero", 1440, 900);
await shot("landing-mobile", 390, 844);
await page.evaluate(() => {
  localStorage.setItem("sheba.lang", "bn");
  window.dispatchEvent(new Event("sheba:lang"));
});
await shot("landing-hero-bangla", 1440, 900);
await page.evaluate(() => {
  localStorage.setItem("sheba.lang", "en");
  window.dispatchEvent(new Event("sheba:lang"));
});

// Portal.
await page.setViewport({ width: 1440, height: 900 });
await page.goto(`${BASE}/portal/login`, { waitUntil: "networkidle2" });
await page.type('input[type="email"]', process.env.REVIEWER_EMAIL);
await page.type('input[type="password"]', process.env.REVIEWER_PASSWORD);
await page.click('button[type="submit"]');
await page.waitForSelector("tbody tr");
await page.evaluate((keep) => {
  for (const row of document.querySelectorAll("tbody tr")) {
    if (!keep.some((n) => row.textContent.includes(n))) row.remove();
  }
}, TEST_NUMBERS);
await shot("portal-calls", 1440, 900);

await page.goto(`${BASE}/portal/calls/${showcase.id}`, { waitUntil: "networkidle2" });
await page.waitForFunction(() => document.body.innerText.includes("Captured details"));
await page.waitForSelector("audio[src]", { timeout: 15_000 }).catch(() => {});
await shot("portal-call-detail", 1440, 900, true);

await page.goto(`${BASE}/portal/data-model`, { waitUntil: "networkidle2" });
await page.waitForFunction(() => document.body.innerText.includes("How a call becomes data"));
await shot("portal-data-model", 1440, 900, true);

await browser.close();
