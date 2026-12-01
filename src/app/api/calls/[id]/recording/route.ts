import { RECORDING_TYPES, type RecordingType } from "@/lib/calls/finalize";
import { isAuthorizedForCall, readJson } from "@/lib/server/call-auth";
import { getCallStore } from "@/lib/server/deps";

/**
 * Gives the browser a one-off signed URL to upload this call's recording straight into the private
 * storage bucket. The audio never passes through this server and the bucket stays private. The
 * bucket itself enforces the size limit and the allowed audio types.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isAuthorizedForCall(request, id)) return Response.json({ error: "unauthorized" }, { status: 401 });

  const parsed = await readJson(request, 1024);
  const requested = parsed.ok && typeof parsed.body.mimeType === "string" ? parsed.body.mimeType : "audio/webm";
  if (!(requested in RECORDING_TYPES)) return Response.json({ error: "unsupported_type" }, { status: 400 });

  const store = getCallStore();
  const call = await store.getCall(id);
  if (!call) return Response.json({ error: "not_found" }, { status: 404 });
  if (call.status !== "in_progress") return Response.json({ error: "call_ended" }, { status: 409 });

  try {
    return Response.json(await store.createRecordingUpload(id, requested as RecordingType));
  } catch (err) {
    console.error(`[recording] could not create upload url for call ${id}`, err);
    return Response.json({ error: "recording_unavailable" }, { status: 502 });
  }
}
