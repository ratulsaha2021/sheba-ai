import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signCallToken } from "@/lib/calls/token";

const CALL_ID = "0b0e7a52-7a0f-4d0b-9a47-0d2f4a1c9e11";
const getCall = vi.fn();
const createRecordingUpload = vi.fn();

vi.mock("@/lib/server/deps", () => ({ getCallStore: () => ({ getCall, createRecordingUpload }) }));

import { POST } from "./route";

const request = (body: unknown, token = signCallToken(CALL_ID, "s")) =>
  POST(
    new Request(`http://localhost/api/calls/${CALL_ID}/recording`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-call-token": token },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: CALL_ID }) },
  );

describe("POST /api/calls/[id]/recording", () => {
  beforeEach(() => {
    vi.stubEnv("CALL_SIGNING_SECRET", "s");
    getCall.mockReset().mockResolvedValue({ id: CALL_ID, status: "in_progress", startedAt: new Date(), patientId: null });
    createRecordingUpload.mockReset().mockResolvedValue({ path: "p", signedUrl: "https://upload" });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("issues a WebM upload by default and an MP4 one for Safari", async () => {
    expect((await request({})).status).toBe(200);
    expect(createRecordingUpload).toHaveBeenLastCalledWith(CALL_ID, "audio/webm");
    await request({ mimeType: "audio/mp4" });
    expect(createRecordingUpload).toHaveBeenLastCalledWith(CALL_ID, "audio/mp4");
  });

  it("refuses any other file type", async () => {
    // Pen test: 6 MB of HTML was accepted as a recording.
    expect((await request({ mimeType: "text/html" })).status).toBe(400);
    expect(createRecordingUpload).not.toHaveBeenCalled();
  });

  it("refuses without this call's token, or for a call that has ended", async () => {
    expect((await request({}, "00")).status).toBe(401);
    getCall.mockResolvedValue({ id: CALL_ID, status: "booked", startedAt: new Date(), patientId: null });
    expect((await request({})).status).toBe(409);
  });
});
