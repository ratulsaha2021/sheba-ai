import { auditCopy, isAuthorizedForCall, MAX_CALL_MS, readJson } from "@/lib/server/call-auth";
import { getCallStore, getRepo } from "@/lib/server/deps";
import { runTool, type ToolResult } from "@/lib/voice/tools";

/** Tool arguments are a few short fields; anything bigger is not from our client. */
const MAX_BODY_BYTES = 8 * 1024;
/** A long real call uses a few dozen tools. */
const MAX_TOOL_CALLS = 60;

/**
 * Executes one agent tool call. The Live session runs in the browser, so the browser relays the
 * model's tool call here; the server does the validation and the database write and returns the
 * result for the browser to hand back to the model. Every call is written to the audit trail.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isAuthorizedForCall(request, id)) return Response.json({ error: "unauthorized" }, { status: 401 });

  const parsed = await readJson(request, MAX_BODY_BYTES);
  if (!parsed.ok) return Response.json({ error: parsed.status === 413 ? "too_large" : "bad_request" }, { status: parsed.status });
  const { body } = parsed;
  const name = typeof body.name === "string" ? body.name.slice(0, 64) : "";
  if (!name) return Response.json({ error: "bad_request" }, { status: 400 });
  const args = body.args && typeof body.args === "object" && !Array.isArray(body.args) ? (body.args as Record<string, unknown>) : {};

  const call = await getCallStore().getCall(id);
  if (!call) return Response.json({ error: "not_found" }, { status: 404 });
  if (call.status !== "in_progress" || Date.now() - call.startedAt.getTime() > MAX_CALL_MS) {
    return Response.json({ error: "call_ended" }, { status: 409 });
  }

  const repo = getRepo();
  if ((await repo.countEvents(id, "tool_call")) >= MAX_TOOL_CALLS) {
    return Response.json({ error: "too_many_tool_calls" }, { status: 429 });
  }

  let result: ToolResult;
  try {
    result = await runTool(name, args, { repo, callId: id, now: new Date() });
  } catch (err) {
    console.error(`[tool] ${name} failed for call ${id}`, err);
    result = { ok: false, error: "internal_error", say: "সিস্টেমে একটু সমস্যা হচ্ছে। ক্ষমা চেয়ে বলো ক্লিনিক থেকে ফোন করা হবে।" };
  }

  try {
    await repo.logEvent(id, "tool_call", { name, args: auditCopy(args), ok: result.ok, ...(result.error ? { error: result.error } : {}) });
  } catch (err) {
    console.error(`[tool] could not write audit event for call ${id}`, err);
  }
  return Response.json(result);
}
