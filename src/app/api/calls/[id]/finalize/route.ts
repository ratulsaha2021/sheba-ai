import { finalizeCall, type FinalizeInput } from "@/lib/calls/finalize";
import { extractWithGemini } from "@/lib/calls/llm";
import { isAuthorizedForCall, readJson } from "@/lib/server/call-auth";
import { getCallStore } from "@/lib/server/deps";

/** Extraction calls a language model; give it room on serverless. */
export const maxDuration = 60;

/** 400 turns of 2,000 characters is the most finalize keeps; the transcript of a real call is far smaller. */
const MAX_BODY_BYTES = 512 * 1024;

/**
 * Called by the browser when a call ends, with the transcript it collected during the call.
 * Stores the transcript, extracts and validates the structured fields, and closes the call.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isAuthorizedForCall(request, id)) return Response.json({ error: "unauthorized" }, { status: 401 });

  const parsed = await readJson(request, MAX_BODY_BYTES);
  if (!parsed.ok) return Response.json({ error: parsed.status === 413 ? "too_large" : "bad_request" }, { status: parsed.status });
  const { body } = parsed;

  try {
    const result = await finalizeCall(
      { store: getCallStore(), extract: extractWithGemini, now: new Date() },
      {
        callId: id,
        endReason: typeof body.endReason === "string" ? body.endReason : "caller_hangup",
        hasRecording: body.hasRecording === true,
        turns: (Array.isArray(body.turns) ? body.turns : []) as FinalizeInput["turns"],
      },
    );
    return Response.json(result, { status: result.ok ? 200 : 404 });
  } catch (err) {
    console.error(`[finalize] call ${id} could not be finalized`, err);
    return Response.json({ error: "finalize_failed" }, { status: 500 });
  }
}
