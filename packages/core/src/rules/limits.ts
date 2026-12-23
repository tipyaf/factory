export const REQUEST_LIMITS = { perMinute: 600, urlLength: 2048 } as const;

const WINDOW_MS = 60_000;

export type Taken =
  | { readonly ok: true; readonly times: readonly number[] }
  | { readonly ok: false; readonly times: readonly number[]; readonly retryAfter: number };

/** `times` holds the accepted requests, oldest first, in the milliseconds of `now`. */
export function takeRequest(times: readonly number[], now: number): Taken {
  const recent = times.filter((time) => now - time < WINDOW_MS);
  const [oldest] = recent;
  if (oldest === undefined || recent.length < REQUEST_LIMITS.perMinute) return { ok: true, times: [...recent, now] };
  return { ok: false, times: recent, retryAfter: Math.max(1, Math.ceil((oldest + WINDOW_MS - now) / 1000)) };
}

export function isUrlTooLong(url: string): boolean {
  return url.length > REQUEST_LIMITS.urlLength;
}

export function declaresBody(headers: Headers): boolean {
  const length = headers.get("Content-Length");
  return (length !== null && length !== "0") || headers.has("Transfer-Encoding");
}
