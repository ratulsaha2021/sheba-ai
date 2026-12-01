/**
 * End-to-end test of the staff portal in a real browser.
 *   npm run test:e2e:portal          (E2E_BASE_URL to point at a deployment, E2E_SHOTS=dir for screenshots)
 * Signs in as the reviewer (credentials from .env.local) and walks the path in the brief:
 * log in -> find the call -> open it -> see transcript and patient details.
 */
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer-core";

process.loadEnvFile(".env.local");
const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const shots = process.env.E2E_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const executablePath = [
  process.env.E2E_BROWSER,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/google-chrome",
].find((p) => p && existsSync(p));
if (!executablePath) throw new Error("No Edge/Chrome found. Set E2E_BROWSER.");

const checks = [];
const check = (label, ok, detail = "") => {
  checks.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
};

const browser = await puppeteer.launch({ executablePath, headless: true });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const shot = async (name, viewport = { width: 1440, height: 900 }) => {
    if (!shots) return;
    await page.setViewport(viewport);
    await new Promise((r) => setTimeout(r, 400));
    await page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true });
  };
  const bodyText = () => page.evaluate(() => document.body.innerText);
  const waitForText = (text, timeout = 20_000) => page.waitForFunction((t) => document.body.innerText.includes(t), { timeout }, text);

  await page.setViewport({ width: 1440, height: 900 });

  // Signed out: the portal sends you to the login page and shows no data.
  await page.goto(`${BASE}/portal`, { waitUntil: "networkidle2" });
  await page.waitForFunction(() => location.pathname === "/portal/login", { timeout: 15_000 });
  check("signed-out visitor is sent to the login page", !(await bodyText()).includes("Total calls"));

  await page.type('input[type="email"]', process.env.REVIEWER_EMAIL);
  await page.type('input[type="password"]', "definitely-not-the-password");
  await page.click('button[type="submit"]');
  await waitForText("do not match");
  check("wrong password is rejected with a clear message", true);
  await shot("portal-login");

  await page.$eval('input[type="password"]', (el) => (el.value = ""));
  await page.type('input[type="password"]', process.env.REVIEWER_PASSWORD);
  await page.click('button[type="submit"]');
  await waitForText("Total calls");
  await page.waitForSelector("tbody tr");
  const rowCount = (await page.$$("tbody tr")).length;
  check("reviewer signs in and sees the call list", rowCount > 0, `${rowCount} calls`);
  const header = await page.$$eval("thead th", (ths) => ths.map((th) => th.textContent));
  check("list shows date, time, caller, duration and status", ["Date", "Time", "Caller", "Duration", "Status"].every((h) => header.includes(h)));
  await shot("portal-calls");

  // Filter by status, then search by phone typed in Bangla digits.
  await page.select("select", "booked");
  await page.waitForFunction(() => [...document.querySelectorAll("tbody tr")].every((tr) => tr.textContent.includes("Booked")));
  const booked = (await page.$$("tbody tr")).length;
  check("status filter narrows the list", booked > 0 && booked <= rowCount, `${booked} booked`);
  await page.select("select", "");
  await page.type('input[type="search"]', "০১৭১১");
  await page.waitForFunction((n) => document.querySelectorAll("tbody tr").length < n || n === 1, {}, rowCount);
  const found = await page.$$eval("tbody tr", (trs) => trs.map((tr) => tr.textContent));
  check("search finds a caller by phone typed in Bangla digits", found.length > 0 && found.every((t) => t.includes("01711")), `${found.length} match`);

  // Open the call: extracted fields, transcript with speakers and timestamps, audit trail, recording.
  await page.click("tbody tr a");
  await waitForText("Captured details");
  await waitForText("Transcript");
  const detail = await bodyText();
  check("call view shows the captured patient details", ["Patient name", "Phone", "Reason for visit", "Preferred date and time", "Outcome"].every((l) => detail.includes(l)));
  check("captured details carry validation flags", detail.includes("Validated"));
  check("transcript has speaker labels and timestamps", detail.includes("Agent (Mitu)") && detail.includes("Caller") && /\d\d:\d\d/.test(detail));
  check("transcript is in Bangla with an English translation", /[\u0980-\u09FF]{4,}/.test(detail) && detail.includes("Show English"));
  check("the agent's tool calls are listed", detail.includes("What the agent did") && /check_availability|book_appointment|find_appointments|reschedule_appointment|request_callback|end_call/.test(detail));
  const hasAudio = await page.waitForSelector("audio[src]", { timeout: 15_000 }).then(() => true).catch(() => false);
  check("recording is playable through a signed URL", hasAudio);
  await shot("portal-call-detail");
  await shot("portal-call-detail-mobile", { width: 390, height: 844 });
  await page.setViewport({ width: 1440, height: 900 });

  for (const [href, text, name] of [
    ["/portal/appointments", "Bookings made by the caller", "portal-appointments"],
    ["/portal/callbacks", "To call back", "portal-callbacks"],
    ["/portal/data-model", "How a call becomes data", "portal-data-model"],
  ]) {
    await page.goto(`${BASE}${href}`, { waitUntil: "networkidle2" });
    await waitForText(text);
    check(`${href} loads`, true);
    await shot(name);
  }
  await page.goto(`${BASE}/portal`, { waitUntil: "networkidle2" });
  await waitForText("Total calls");
  await shot("portal-calls-mobile", { width: 390, height: 844 });
  await page.setViewport({ width: 1440, height: 900 });

  // Sign out: back to the login page, and the data is gone.
  await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Sign out")).click());
  await page.waitForFunction(() => location.pathname === "/portal/login", { timeout: 15_000 });
  check("sign out returns to the login page", true);
  check("no uncaught page errors", errors.length === 0, errors.slice(0, 2).join(" | "));

  if (shots) {
    await page.goto(BASE, { waitUntil: "networkidle2" });
    await shot("landing-desktop");
    await shot("landing-mobile", { width: 390, height: 844 });
  }
} finally {
  await browser.close();
}

const failed = checks.filter((ok) => !ok).length;
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
