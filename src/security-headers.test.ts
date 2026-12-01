import { describe, expect, it } from "vitest";
import nextConfig from "../next.config";

describe("security headers", () => {
  it("are sent on every route", async () => {
    // Pen test: no CSP, X-Frame-Options, nosniff, Referrer-Policy or Permissions-Policy.
    const rules = await nextConfig.headers!();
    const all = rules.find((r) => r.source === "/:path*");
    expect(all).toBeDefined();
    const headers = Object.fromEntries(all!.headers.map((h) => [h.key.toLowerCase(), h.value]));

    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["permissions-policy"]).toContain("microphone=(self)");
    expect(headers["permissions-policy"]).toContain("camera=()");

    const csp = headers["content-security-policy"];
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    // The pieces the app actually needs, and nothing broader.
    expect(csp).toMatch(/connect-src [^;]*wss:\/\/generativelanguage\.googleapis\.com/);
    expect(csp).toMatch(/connect-src [^;]*https:\/\/\*\.supabase\.co/);
    expect(csp).toMatch(/connect-src [^;]*wss:\/\/\*\.supabase\.co/);
    expect(csp).toMatch(/media-src [^;]*https:\/\/\*\.supabase\.co/);
    expect(csp).not.toMatch(/script-src [^;]*\*/);
  });
});
