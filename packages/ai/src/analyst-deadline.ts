export interface AnalystDeadline {
  readonly signal: AbortSignal;
  readonly expiresAtEpochMs: number;
  expired(): boolean;
  cancel(): void;
  run<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T>;
}

/** One monotonic deadline across private source checks, inference and save. */
export function analystDeadline(timeoutMs: number): AnalystDeadline | null {
  // Forty core-source maps plus reduction must have a finite run-level cap.
  // Platform policy may choose a shorter budget.
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000)
    return null;
  const endsAt = performance.now() + timeoutMs;
  const expiresAtEpochMs = Date.now() + timeoutMs;
  const controller = new AbortController();
  const expired = () => controller.signal.aborted || performance.now() >= endsAt;
  return {
    signal: controller.signal, expiresAtEpochMs, expired,
    cancel: () => controller.abort(),
    async run<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
      const remaining = Math.ceil(endsAt - performance.now());
      if (expired() || remaining <= 0) {
        controller.abort();
        throw new Error("Analyst draft deadline elapsed");
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const result = await Promise.race([operation(controller.signal), new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new Error("Analyst draft deadline elapsed"));
          }, remaining);
        })]);
        if (expired()) throw new Error("Analyst draft deadline elapsed");
        return result;
      } finally { if (timer) clearTimeout(timer); }
    },
  };
}
