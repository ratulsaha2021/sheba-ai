import { callSigningSecret, verifyCallToken } from "@/lib/calls/token";
import { TOKEN_SESSION_MS } from "@/lib/voice/config";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A call can run at most as long as its voice token, plus a minute for the hang-up to land. */
export const MAX_CALL_MS = TOKEN_SESSION_MS + 60_000;

/** True when the request carries the token the session route issued for this call id. */
export function isAuthorizedForCall(request: Request, callId: string): boolean {
  return UUID.test(callId) && verifyCallToken(callId, request.headers.get("x-call-token"), callSigningSecret());
}

export type JsonBody = { ok: true; body: Record<string, unknown> } | { ok: false; status: 400 | 413 };

/**
 * Reads a JSON object body, refusing anything larger than `maxBytes` before parsing it.
 * Bodies come from the visitor's browser, so their size is the attacker's choice.
 */
export async function readJson(request: Request, maxBytes: number): Promise<JsonBody> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > maxBytes) return { ok: false, status: 413 };
  let text: string;
  try {
    text = await request.text();
  } catch {
    return { ok: false, status: 400 };
  }
  if (Buffer.byteLength(text) > maxBytes) return { ok: false, status: 413 };
  try {
    const body: unknown = JSON.parse(text);
    return body && typeof body === "object" && !Array.isArray(body) ? { ok: true, body: body as Record<string, unknown> } : { ok: false, status: 400 };
  } catch {
    return { ok: false, status: 400 };
  }
}

/** A bounded copy of untrusted arguments for the audit log: short strings, few keys. */
export function auditCopy(args: Record<string, unknown>, maxKeys = 12, maxChars = 160): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(args)
      .slice(0, maxKeys)
      .map(([key, value]) => [
        key.slice(0, 40),
        typeof value === "string" ? value.slice(0, maxChars) : typeof value === "number" || typeof value === "boolean" || value === null ? value : "[omitted]",
      ]),
  );
}
