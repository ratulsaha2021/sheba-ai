import { describe, expect, it, vi } from "vitest";
import { withModelFallback } from "./fallback";

const overloaded = Object.assign(new Error("This model is currently experiencing high demand."), { status: 503 });
const rateLimited = Object.assign(new Error("quota"), { status: 429 });
const badRequest = Object.assign(new Error("invalid argument"), { status: 400 });
const noWait = { delayMs: 0 };

describe("withModelFallback", () => {
  it("uses the first model when it answers", async () => {
    const call = vi.fn(async (model: string) => `ok:${model}`);
    expect(await withModelFallback(["a", "b"], call, noWait)).toEqual({ model: "a", value: "ok:a" });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("retries once, then moves to the next model when one is overloaded or rate limited", async () => {
    // Real run: the extraction model returned 503 "high demand" and the call was filed without a summary.
    const call = vi.fn(async (model: string) => {
      if (model === "a") throw overloaded;
      if (model === "b") throw rateLimited;
      return "ok";
    });
    expect(await withModelFallback(["a", "b", "c"], call, noWait)).toEqual({ model: "c", value: "ok" });
    expect(call.mock.calls.map((c) => c[0])).toEqual(["a", "a", "b", "b", "c"]);
  });

  it("does not retry or switch models for a request the model rejects", async () => {
    const call = vi.fn(async () => {
      throw badRequest;
    });
    await expect(withModelFallback(["a", "b"], call, noWait)).rejects.toBe(badRequest);
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("gives up with the last error when every model is busy", async () => {
    const call = vi.fn(async () => {
      throw overloaded;
    });
    await expect(withModelFallback(["a", "b"], call, noWait)).rejects.toBe(overloaded);
    expect(call).toHaveBeenCalledTimes(4);
  });
});
