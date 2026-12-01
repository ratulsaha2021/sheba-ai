/**
 * End-to-end conversation test: a synthetic caller holds a real spoken conversation with the
 * receptionist in a real browser, and the result is checked in the database.
 *
 *   node tests/e2e/conversation.e2e.mjs booking      (or: enquiry | medical)
 *   E2E_BASE_URL=https://... node tests/e2e/conversation.e2e.mjs booking
 *
 * The page's microphone is replaced with an audio graph the test controls. The caller's lines
 * (tests/e2e/audio/<scenario>/NN.wav, made by make-audio.mjs) are played into it one at a time,
 * each after the receptionist has finished speaking - so turn-taking is real, not timed.
 * The call is kept in the database (it is genuine pipeline output) unless E2E_KEEP=0.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import puppeteer from "puppeteer-core";
import { SCENARIOS } from "./scenarios.mjs";

process.loadEnvFile(".env.local");
const name = process.argv[2] ?? "booking";
const scenario = SCENARIOS[name];
if (!scenario) throw new Error(`Unknown scenario "${name}". Use one of: ${Object.keys(SCENARIOS).join(", ")}`);
const audioDir = path.join("tests", "e2e", "audio", name);
const clips = existsSync(audioDir) ? readdirSync(audioDir).filter((f) => f.endsWith(".wav")).sort() : [];
if (clips.length !== scenario.lines.length) throw new Error(`Run: node tests/e2e/make-audio.mjs ${name}`);

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const executablePath = [
  process.env.E2E_BROWSER,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/google-chrome",
].find((p) => p && existsSync(p));
if (!executablePath) throw new Error("No Edge/Chrome found. Set E2E_BROWSER.");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** How long after the receptionist stops the caller starts talking. Real people answer fast. */
const REPLY_AFTER_S = Number(process.env.E2E_REPLY_AFTER_S ?? 1.2);
const checks = [];
const waits = [];
const check = (label, ok, detail = "") => {
  checks.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
};

const browser = await puppeteer.launch({
  executablePath,
  headless: true,
  args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio", "--use-fake-ui-for-media-stream"],
});

let callId;
try {
  const page = await browser.newPage();
  page.on("response", async (r) => {
    if (r.url().endsWith("/api/voice/session") && r.ok()) callId = (await r.json()).callId;
  });

  // Replace the microphone with a stream the test can speak into, and track when the agent's
  // audio is scheduled to finish so the caller never talks over her by accident.
  await page.evaluateOnNewDocument((echoGain) => {
    const startSource = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (when = 0, ...rest) {
      if (!this.__caller && this.buffer) {
        const at = Math.max(when, this.context.currentTime);
        window.__agent = { ctx: this.context, end: Math.max(window.__agent?.end ?? 0, at + this.buffer.duration) };
        // Optional: leak the agent's voice back into the "microphone", the way laptop speakers do
        // when echo cancellation is imperfect (E2E_ECHO=0.2). Real callers hit this; a silent
        // synthetic microphone does not.
        if (echoGain > 0 && window.__caller) {
          const { ctx, out } = window.__caller;
          const copy = ctx.createBuffer(1, this.buffer.length, this.buffer.sampleRate);
          copy.copyToChannel(this.buffer.getChannelData(0), 0);
          const echo = ctx.createBufferSource();
          echo.__caller = true;
          echo.buffer = copy;
          const gain = ctx.createGain();
          gain.gain.value = echoGain;
          echo.connect(gain).connect(out);
          echo.start(ctx.currentTime + (at - this.context.currentTime) + 0.06);
        }
      }
      return startSource.call(this, when, ...rest);
    };
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext();
      const out = ctx.createMediaStreamDestination();
      window.__caller = { ctx, out };
      return out.stream;
    };
    window.__say = async (base64) => {
      const { ctx, out } = window.__caller;
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const buffer = await ctx.decodeAudioData(bytes.buffer);
      const source = ctx.createBufferSource();
      source.__caller = true;
      source.buffer = buffer;
      source.connect(out);
      source.start();
      return buffer.duration;
    };
    /** Seconds since the agent's queued speech ran out (negative while she is still talking). */
    window.__agentQuietFor = () => (window.__agent ? window.__agent.ctx.currentTime - window.__agent.end : -1);
  }, Number(process.env.E2E_ECHO ?? 0));

  const transcript = () =>
    page.$$eval('section[aria-label="Live transcript"] > div > div', (rows) =>
      rows.map((row) => ({ who: row.querySelector("span")?.textContent, text: row.querySelector("p")?.textContent ?? "" })),
    );

  /** Waits until the receptionist has finished a turn: her audio has ended and no new words arrive. */
  async function agentFinished(timeoutMs = 45_000) {
    const deadline = Date.now() + timeoutMs;
    let lastText = "";
    let stableSince = Date.now();
    while (Date.now() < deadline) {
      const turns = await transcript();
      const text = turns.map((t) => t.text).join("|");
      if (text !== lastText) {
        lastText = text;
        stableSince = Date.now();
      }
      const quiet = await page.evaluate(() => window.__agentQuietFor());
      const agentSpokeLast = turns.at(-1)?.who === "Mitu";
      if (agentSpokeLast && quiet > REPLY_AFTER_S && Date.now() - stableSince > 1500) return true;
      if (!(await page.$("button.btn-danger"))) return false; // call already ended
      await sleep(250);
    }
    return false;
  }

  if (scenario.setup) {
    await scenario.setup(createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } }));
  }
  await page.goto(BASE, { waitUntil: "networkidle2" });
  await (await page.waitForSelector("button.btn-primary")).click();
  await page.waitForFunction(() => document.querySelector('[role="status"]')?.textContent?.includes("Live"), { timeout: 30_000 });
  console.log(`call ${callId} is live (${name} scenario)\n`);

  for (const [i, clip] of clips.entries()) {
    if (!(await agentFinished())) break;
    const seconds = await page.evaluate((b64) => window.__say(b64), readFileSync(path.join(audioDir, clip)).toString("base64"));
    console.log(`  caller says line ${i + 1}: ${scenario.lines[i]}`);
    await sleep(seconds * 1000 + 300);
    // How long the caller waits for an answer is the number a real person feels.
    const spokeAt = Date.now();
    const before = (await transcript()).filter((t) => t.who === "Mitu").map((t) => t.text).join("|");
    while (Date.now() - spokeAt < 30_000) {
      const now = (await transcript()).filter((t) => t.who === "Mitu").map((t) => t.text).join("|");
      if (now !== before || !(await page.$("button.btn-danger"))) break;
      await sleep(150);
    }
    const waited = (Date.now() - spokeAt) / 1000;
    waits.push(waited);
    console.log(`      receptionist answered after ${waited.toFixed(1)}s${waited > 6 ? "   <-- SLOW / NOT HEARD" : ""}`);
  }

  // The receptionist should say goodbye and hang up by herself; fall back to hanging up.
  const endedByAgent = await page
    .waitForFunction(() => document.body.textContent.includes("This call is now in the staff portal"), { timeout: 40_000 })
    .then(() => true)
    .catch(() => false);
  if (!endedByAgent) {
    const [hangUp] = await page.$$("button.btn-danger");
    if (hangUp) await hangUp.click();
    await page.waitForFunction(() => document.body.textContent.includes("This call is now in the staff portal"), { timeout: 60_000 });
  }
  check("receptionist ended the call herself after the goodbye", endedByAgent);
  check("every caller line was answered within 6 seconds", waits.every((w) => w <= 6), waits.map((w) => w.toFixed(1)).join(", "));

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const { data: call } = await db
    .from("calls")
    .select("status, outcome, intent, duration_s, summary_en, patients(full_name, phone_e164), call_extractions(patient_name, patient_name_en, phone_e164, reason_for_visit, preferred_date, preferred_time, validation)")
    .eq("id", callId)
    .single();
  const { data: turns } = await db.from("transcript_turns").select("speaker, text_bn, text_en, started_ms").eq("call_id", callId).order("seq");
  const { data: events } = await db.from("call_events").select("type, payload").eq("call_id", callId).order("id");

  console.log("\n--- transcript as stored ---");
  for (const t of turns ?? []) console.log(`${String(Math.round((t.started_ms ?? 0) / 1000)).padStart(4)}s ${t.speaker.padEnd(6)} ${t.text_bn}`);
  console.log("\n--- what the agent did ---");
  for (const e of events ?? []) console.log(`  ${e.type}${e.type === "tool_call" ? ` ${e.payload.name} ${e.payload.ok ? "ok" : e.payload.error} ${JSON.stringify(e.payload.args)}` : ""}`);
  console.log("\n--- call record ---");
  console.log(JSON.stringify(call, null, 1));
  console.log("");

  check(`status is ${scenario.expect.status}`, call?.status === scenario.expect.status, `got ${call?.status}`);
  check(`outcome is ${scenario.expect.outcome}`, call?.outcome === scenario.expect.outcome, `got ${call?.outcome}`);
  if (scenario.expect.phone) {
    check("phone captured and validated", call?.patients?.phone_e164 === scenario.expect.phone, `got ${call?.patients?.phone_e164 ?? call?.call_extractions?.phone_e164}`);
  }
  const agentText = (turns ?? []).filter((t) => t.speaker === "agent").map((t) => t.text_bn).join(" ");
  // Hindi letters, CJK or Spanish punctuation would mean the agent drifted out of Bangla.
  // (U+0964, the danda "\u0964", sits in the Devanagari block but is ordinary Bangla punctuation.)
  check("agent stayed in Bangla", !/[\u0904-\u0939\u4e00-\u9fff\u3040-\u30ff\u00bf\u00a1]/.test(agentText));
  check("agent never said the Kolkata-ism ডাক্তার বাবু", !agentText.includes("ডাক্তার বাবু"));
  check("summary and English transcript were produced", Boolean(call?.summary_en) && (turns ?? []).some((t) => t.text_en));

  if (process.env.E2E_KEEP === "0") {
    // Remove only what this call created; earlier calls on the same number keep their data.
    const { data: started } = await db.from("calls").select("started_at, patient_id").eq("id", callId).single();
    await db.storage.from("recordings").remove([`calls/${callId}.webm`, `calls/${callId}.m4a`]);
    await db.from("appointments").delete().eq("call_id", callId);
    await db.from("callbacks").delete().eq("call_id", callId);
    await db.from("calls").delete().eq("id", callId);
    if (started?.patient_id) {
      const { count } = await db.from("appointments").select("*", { count: "exact", head: true }).eq("patient_id", started.patient_id);
      const { count: otherCalls } = await db.from("calls").select("*", { count: "exact", head: true }).eq("patient_id", started.patient_id);
      if (!count && !otherCalls) await db.from("patients").delete().eq("id", started.patient_id).gte("created_at", started.started_at);
    }
    console.log("(test call removed)");
  }
} finally {
  await browser.close();
}

const failed = checks.filter((ok) => !ok).length;
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
