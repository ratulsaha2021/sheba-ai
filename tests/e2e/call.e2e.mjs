/**
 * End-to-end browser test of a call, with no human and no real microphone.
 *
 *   npm run test:e2e                      (against http://localhost:3000, start `npm run dev` first)
 *   E2E_BASE_URL=https://... npm run test:e2e
 *
 * Launches the locally installed Edge/Chrome with a fake microphone (optionally fed from a WAV via
 * E2E_FAKE_AUDIO), clicks "Talk to our Bangla caller", waits for the receptionist to greet, hangs
 * up, and then checks the call, its transcript and its recording in Supabase.
 */
import { existsSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import puppeteer from "puppeteer-core";

process.loadEnvFile(".env.local");
const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const BROWSERS = [
  process.env.E2E_BROWSER,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter(Boolean);
const executablePath = BROWSERS.find((p) => existsSync(p));
if (!executablePath) throw new Error("No Edge/Chrome found. Set E2E_BROWSER to the executable path.");

const listenMs = Number(process.env.E2E_LISTEN_MS ?? 9000);
const fakeAudio = process.env.E2E_FAKE_AUDIO;
const checks = [];
const check = (name, ok, detail = "") => {
  checks.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};

const browser = await puppeteer.launch({
  executablePath,
  headless: true,
  args: [
    "--use-fake-ui-for-media-stream", // auto-accept the microphone prompt
    "--use-fake-device-for-media-stream",
    ...(fakeAudio ? [`--use-file-for-fake-audio-capture=${fakeAudio}`] : []),
    "--autoplay-policy=no-user-gesture-required",
    "--mute-audio",
  ],
});

let callId;
try {
  const page = await browser.newPage();
  const consoleErrors = [];
  page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
  page.on("pageerror", (e) => consoleErrors.push(String(e)));
  page.on("response", async (r) => {
    if (r.url().endsWith("/api/voice/session") && r.ok()) callId = (await r.json()).callId;
  });

  await page.goto(BASE, { waitUntil: "networkidle2" });
  const button = await page.waitForSelector("button.btn-primary");
  check("hero shows the call-to-action", (await button.evaluate((el) => el.textContent)).includes("Talk to our Bangla caller"));
  check("3D canvas is rendered in the hero", (await page.$("canvas")) !== null);

  await button.click();
  await page.waitForFunction(() => document.querySelector('[role="status"]')?.textContent?.includes("Live"), { timeout: 30_000 });
  check("call goes live", true, `call ${callId}`);

  // The receptionist greets first; her words arrive as live transcript.
  await page.waitForFunction(() => /[\u0980-\u09FF]/.test(document.querySelector('section[aria-label="Live transcript"]')?.textContent ?? ""), {
    timeout: 30_000,
  });
  const greeting = await page.$eval('section[aria-label="Live transcript"] p.font-bangla', (el) => el.textContent);
  check("receptionist greets in Bangla", /[\u0980-\u09FF]/.test(greeting), greeting.slice(0, 70));

  await new Promise((r) => setTimeout(r, listenMs));
  const turnsOnScreen = await page.$$eval('section[aria-label="Live transcript"] p.font-bangla', (els) => els.map((el) => el.textContent));

  const [hangUp] = await page.$$("button.btn-danger");
  await hangUp.click();
  await page.waitForFunction(() => document.body.textContent.includes("This call is now in the staff portal"), { timeout: 60_000 });
  check("call ends and is confirmed as saved", true);
  check("no browser console errors", consoleErrors.length === 0, consoleErrors.slice(0, 2).join(" | "));

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const { data: call } = await db.from("calls").select("status, outcome, duration_s, end_reason, recording_path").eq("id", callId).single();
  check("call row is closed", call && call.status !== "in_progress" && call.end_reason === "caller_hangup", JSON.stringify(call));
  check("duration recorded", (call?.duration_s ?? 0) >= Math.floor(listenMs / 1000));

  const { data: turns } = await db.from("transcript_turns").select("speaker, text_bn, started_ms").eq("call_id", callId).order("seq");
  check("transcript stored with speakers", (turns?.length ?? 0) >= 1 && turns[0].speaker === "agent", `${turns?.length} turns, ${turnsOnScreen.length} on screen`);
  for (const t of turns ?? []) console.log(`      ${String(t.started_ms).padStart(6)}ms ${t.speaker.padEnd(6)} ${t.text_bn.slice(0, 90)}`);

  if (call?.recording_path) {
    const { data: file } = await db.storage.from("recordings").download(call.recording_path);
    check("recording uploaded to private storage", (file?.size ?? 0) > 2000, `${file?.size} bytes`);
  } else {
    check("recording uploaded to private storage", false, "no recording_path");
  }

  if (process.env.E2E_KEEP !== "1") {
    if (call?.recording_path) await db.storage.from("recordings").remove([call.recording_path]);
    await db.from("calls").delete().eq("id", callId);
    console.log("      (test call removed; set E2E_KEEP=1 to keep it)");
  }
} finally {
  await browser.close();
}

const failed = checks.filter((ok) => !ok).length;
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
