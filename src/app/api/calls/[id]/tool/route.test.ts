import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signCallToken } from "@/lib/calls/token";
import { FakeRepo } from "@/lib/clinic/testing/fake-repo";

const CALL_ID = "0b0e7a52-7a0f-4d0b-9a47-0d2f4a1c9e11";
const SECRET = "signing-secret";

let repo: FakeRepo;
const getCall = vi.fn();

vi.mock("@/lib/server/deps", () => ({
  getRepo: () => repo,
  getCallStore: () => ({ getCall }),
}));

import { POST } from "./route";

function request(body: unknown, token: string | null = signCallToken(CALL_ID, SECRET), id = CALL_ID) {
  const req = new Request(`http://localhost/api/calls/${id}/tool`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { "x-call-token": token } : {}) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return POST(req, { params: Promise.resolve({ id }) });
}

describe("POST /api/calls/[id]/tool", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-14T10:00:00Z"));
    vi.stubEnv("CALL_SIGNING_SECRET", SECRET);
    vi.spyOn(console, "error").mockImplementation(() => {});
    repo = new FakeRepo();
    getCall.mockReset().mockResolvedValue({ id: CALL_ID, status: "in_progress", startedAt: new Date(), patientId: null });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("rejects a request without a valid call token and touches nothing", async () => {
    for (const token of [null, "deadbeef", signCallToken("another-call", SECRET)]) {
      const res = await request({ name: "book_appointment", args: {} }, token);
      expect(res.status).toBe(401);
    }
    expect(getCall).not.toHaveBeenCalled();
    expect(repo.events).toHaveLength(0);
  });

  it("rejects tools for a call that has already ended", async () => {
    getCall.mockResolvedValue({ id: CALL_ID, status: "booked", startedAt: new Date(), patientId: null });
    const res = await request({ name: "check_availability", args: { date: "2026-11-15" } });
    expect(res.status).toBe(409);
  });

  it("rejects a malformed body", async () => {
    expect((await request("not json")).status).toBe(400);
    expect((await request({ args: {} })).status).toBe(400);
  });

  it("runs the tool, returns its result and writes an audit event", async () => {
    const res = await request({ name: "check_availability", args: { date: "2026-11-15", time: "18:00" } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, requested_time_available: true });
    expect(repo.events).toEqual([
      expect.objectContaining({
        callId: CALL_ID,
        type: "tool_call",
        payload: expect.objectContaining({ name: "check_availability", ok: true, args: { date: "2026-11-15", time: "18:00" } }),
      }),
    ]);
  });

  it("returns a tool-level failure as 200 so the agent can recover in conversation", async () => {
    const res = await request({ name: "book_appointment", args: { patient_name: "তানভীর", phone: "123", date: "2026-11-15", time: "18:00", caller_confirmed: true } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: false, error: "invalid_phone" });
    expect(repo.events.at(-1)?.payload).toMatchObject({ ok: false, error: "invalid_phone" });
  });

  it("rejects oversized request bodies before parsing them", async () => {
    // Pen test: 1 MB of junk arguments were accepted and stored in the audit log.
    const res = await request({ name: "check_availability", args: { date: "2026-11-15", junk: "x".repeat(20_000) } });
    expect(res.status).toBe(413);
    expect(repo.events).toHaveLength(0);
  });

  it("keeps the audit log entry small even for many short arguments", async () => {
    const args = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`k${i}`, "v".repeat(150)]));
    await request({ name: "check_availability", args: { ...args, date: "2026-11-15" } });
    expect(JSON.stringify(repo.events.at(-1)?.payload).length).toBeLessThan(2_500);
  });

  it("stops accepting tools once a call is past its maximum length", async () => {
    // Pen test: a call that was never hung up kept its token valid for tool calls.
    getCall.mockResolvedValue({ id: CALL_ID, status: "in_progress", startedAt: new Date(Date.now() - 17 * 60_000), patientId: null });
    const res = await request({ name: "check_availability", args: { date: "2026-11-15" } });
    expect(res.status).toBe(409);
  });

  it("caps the number of tool calls in one call", async () => {
    for (let i = 0; i < 60; i++) repo.events.push({ callId: CALL_ID, type: "tool_call", payload: {} });
    const res = await request({ name: "check_availability", args: { date: "2026-11-15" } });
    expect(res.status).toBe(429);
  });

  it("turns an unexpected failure into a safe tool result instead of a crash", async () => {
    repo.getContext = async () => {
      throw new Error("database is down: secret-connection-string");
    };
    const res = await request({ name: "check_availability", args: { date: "2026-11-15" } });
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(JSON.parse(text)).toMatchObject({ ok: false, error: "internal_error" });
    expect(text).not.toContain("secret-connection-string");
  });
});
