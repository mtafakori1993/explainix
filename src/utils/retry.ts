/**
 * Pure retry/backoff decision helpers (unit-tested without VS Code).
 */

export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

export function parseRetryAfterMs(header: string | null | undefined): number | undefined {
  if (!header) {
    return undefined;
  }
  const trimmed = header.trim();
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed) * 1000;
  }
  const date = Date.parse(trimmed);
  if (!Number.isNaN(date)) {
    return Math.max(0, date - Date.now());
  }
  return undefined;
}

/**
 * Exponential backoff with jitter. Honors Retry-After when provided.
 * Capped so a misbehaving server cannot stall the extension.
 */
export function computeDelayMs(attempt: number, retryAfterMs: number | undefined, baseMs: number): number {
  if (retryAfterMs !== undefined && retryAfterMs > 0) {
    return Math.min(retryAfterMs, 120_000);
  }
  const safeBase = Math.max(10, baseMs);
  const exponential = safeBase * Math.pow(2, Math.max(0, attempt - 1));
  const jitter = exponential * (0.8 + Math.random() * 0.4);
  return Math.min(Math.round(jitter), 30_000);
}

export function shouldRetry(attempt: number, maxRetries: number, status: number): boolean {
  return attempt <= maxRetries && isRetryableStatus(status);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
