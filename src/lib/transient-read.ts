/** Detect aborted / flaky network reads that SSR loaders should retry. */
export function isTransientReadFailure(error: unknown): boolean {
  if (!error) return false;
  if (typeof error === "object" && error !== null) {
    const name = "name" in error ? String((error as { name?: string }).name) : "";
    const message =
      "message" in error ? String((error as { message?: string }).message) : String(error);
    if (name === "AbortError") return true;
    if (/abort|fetch failed|network|ECONNRESET|ETIMEDOUT|socket/i.test(message)) return true;
  }
  return false;
}
