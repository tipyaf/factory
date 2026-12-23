export const API_ERRORS = {
  INPUT_INVALID: 400,
  BODY_REFUSED: 400,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  RATE_LIMITED: 429,
  STREAM_LIMIT: 429,
  COPY_BUSY: 503,
  INTERNAL: 500,
} as const;

export type ErrorCode = keyof typeof API_ERRORS;

/** The headers a code adds; the `Retry-After` of `RATE_LIMITED` is computed. */
export const ERROR_HEADERS: Readonly<Partial<Record<ErrorCode, Readonly<Record<string, string>>>>> = {
  METHOD_NOT_ALLOWED: { Allow: "GET" },
  STREAM_LIMIT: { "Retry-After": "60" },
  COPY_BUSY: { "Retry-After": "1" },
};

const TITLES: Readonly<Record<(typeof API_ERRORS)[ErrorCode], string>> = {
  400: "Bad Request",
  404: "Not Found",
  405: "Method Not Allowed",
  429: "Too Many Requests",
  500: "Internal Server Error",
  503: "Service Unavailable",
};

export interface ErrorBody {
  readonly type: "about:blank";
  readonly title: string;
  readonly status: number;
  readonly code: ErrorCode;
  readonly error_id: string;
  readonly input?: string | null;
}

/** The only builder of an error. */
export function errorBody(code: ErrorCode, errorId: string, input: string | null = null): ErrorBody {
  const status = API_ERRORS[code];
  const body = { type: "about:blank", title: TITLES[status], status, code, error_id: errorId } as const;
  return code === "INPUT_INVALID" ? { ...body, input } : body;
}

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; " +
    "worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cache-Control": "no-store",
};

export interface LogEntry {
  readonly time: string;
  readonly route: string | null;
  readonly method: string;
  readonly status: number;
  readonly duration_ms: number;
  readonly error_id: string | null;
}

const METHODS = ["GET", "HEAD", "POST", "PUT", "DELETE", "CONNECT", "OPTIONS", "TRACE", "PATCH"];

export function logLine({ time, route, method, status, duration_ms, error_id }: LogEntry): string {
  return JSON.stringify({ time, route, method: METHODS.includes(method) ? method : "OTHER", status, duration_ms, error_id });
}
