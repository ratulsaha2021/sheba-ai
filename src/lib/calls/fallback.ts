/** 429 (quota) and 5xx (overloaded) are worth retrying; anything else is a bad request. */
function isTransient(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  return status === 429 || (typeof status === "number" && status >= 500);
}

/**
 * Calls `call` with each model in turn: one retry per model on a transient error, then the next
 * model. A request the model rejects outright is not retried anywhere, since every model would
 * reject it too.
 */
export async function withModelFallback<T>(
  models: string[],
  call: (model: string) => Promise<T>,
  options: { delayMs?: number } = {},
): Promise<{ model: string; value: T }> {
  const delayMs = options.delayMs ?? 1500;
  let lastError: unknown;
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return { model, value: await call(model) };
      } catch (err) {
        if (!isTransient(err)) throw err;
        lastError = err;
        if (attempt === 0 && delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
  throw lastError;
}
