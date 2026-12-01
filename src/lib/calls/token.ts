import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * A call token proves "this browser started this call". The session route hands it out with the
 * call id; the tool and finalize routes require it, so nobody can write to someone else's call or
 * book appointments without an active call.
 */
export function signCallToken(callId: string, secret: string): string {
  return createHmac("sha256", secret).update(callId).digest("hex");
}

export function verifyCallToken(callId: string, token: string | null | undefined, secret: string): boolean {
  if (!token) return false;
  const expected = Buffer.from(signCallToken(callId, secret), "hex");
  const given = Buffer.from(token, "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function callSigningSecret(): string {
  const secret = process.env.CALL_SIGNING_SECRET;
  if (!secret) throw new Error("CALL_SIGNING_SECRET is not set");
  return secret;
}
