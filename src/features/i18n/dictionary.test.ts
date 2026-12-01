import { describe, expect, it } from "vitest";
import { dictionary } from "./dictionary";

/** Every key path in an object, with array lengths, so the two languages can be compared. */
function shape(value: unknown, path = ""): string[] {
  if (Array.isArray(value)) return [`${path}[${value.length}]`, ...value.flatMap((item, i) => shape(item, `${path}[${i}]`))];
  if (value && typeof value === "object") return Object.entries(value).flatMap(([key, child]) => shape(child, `${path}.${key}`));
  return [path];
}

describe("dictionary", () => {
  it("has exactly the same keys and list lengths in English and Bangla", () => {
    expect(shape(dictionary.bn)).toEqual(shape(dictionary.en));
  });

  it("has no empty strings", () => {
    const strings = (value: unknown): string[] =>
      typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];
    expect([...strings(dictionary.en), ...strings(dictionary.bn)].filter((s) => !s.trim())).toEqual([]);
  });

  it("uses the exact call-to-action wording from the brief", () => {
    expect(dictionary.en.call.start).toBe("Talk to our Bangla caller");
  });

  it("tells visitors before they call that the call is recorded and where it goes", () => {
    // Pen test: calls were recorded and sent to a third party with no notice on the page.
    expect(dictionary.en.call.privacy).toMatch(/recorded/i);
    expect(dictionary.en.call.privacy).toMatch(/Google/);
    expect(dictionary.bn.call.privacy).toContain("রেকর্ড");
  });

  it("has a countdown message with a placeholder for the seconds", () => {
    expect(dictionary.en.call.endsIn).toContain("{s}");
    expect(dictionary.bn.call.endsIn).toContain("{s}");
  });

  it("has a message for every call error the widget can raise", () => {
    const errors = ["unsupported", "mic_denied", "mic_missing", "mic_busy", "mic_error", "busy", "too_many_calls", "unavailable", "connection_lost"];
    expect(Object.keys(dictionary.en.call.errors).sort()).toEqual([...errors].sort());
  });
});
