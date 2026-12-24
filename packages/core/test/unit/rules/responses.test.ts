import { describe, expect, it } from "vitest";
import { errorBody, logLine, SECURITY_HEADERS } from "../../../src/rules/responses.ts";

const ERROR_ID = "0123456789abcdef0123456789abcdef";
const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; " +
  "worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'";

describe("REQ-060/S-1 responses", () => {
  it("REQ-060/S-1/AC-3 each code has its status and body, and the security headers are fixed", () => {
    const expected = [
      ["INPUT_INVALID", 400, "Bad Request"],
      ["BODY_REFUSED", 400, "Bad Request"],
      ["NOT_FOUND", 404, "Not Found"],
      ["METHOD_NOT_ALLOWED", 405, "Method Not Allowed"],
      ["RATE_LIMITED", 429, "Too Many Requests"],
      ["STREAM_LIMIT", 429, "Too Many Requests"],
      ["COPY_BUSY", 503, "Service Unavailable"],
      ["INTERNAL", 500, "Internal Server Error"],
    ] as const;
    for (const [code, status, title] of expected) {
      const body = { type: "about:blank", title, status, code, error_id: ERROR_ID };
      expect(errorBody(code, ERROR_ID, "limit"), code).toStrictEqual(code === "INPUT_INVALID" ? { ...body, input: "limit" } : body);
    }
    expect(errorBody("INPUT_INVALID", ERROR_ID, null)).toMatchObject({ code: "INPUT_INVALID", input: null });

    const headers = new Headers(SECURITY_HEADERS);
    const policy = (headers.get("Permissions-Policy") ?? "").split(",").map((part) => part.trim());
    for (const feature of ["camera", "microphone", "geolocation", "payment", "usb"]) expect(policy).toContain(`${feature}=()`);
    expect(policy.filter((part) => !/^[a-z-]+=\(\)$/.test(part))).toEqual([]);
    headers.delete("Permissions-Policy");
    // The whole list: no `Access-Control-` header and no `Strict-Transport-Security`.
    expect(Object.fromEntries(headers)).toEqual({
      "content-security-policy": CSP,
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
      "cross-origin-opener-policy": "same-origin",
      "cross-origin-resource-policy": "same-origin",
      "cache-control": "no-store",
    });
  });

  it("REQ-060/S-1/AC-3 a log line holds its six fields only, and no method the client made up", () => {
    const entry = { time: "2026-12-23T10:00:00.000Z", route: null, method: "BREW", status: 405, duration_ms: 3, error_id: ERROR_ID };
    const added = { ...entry, cookie: "zebra-quartz" };
    const line = logLine(added);
    expect(line.trimEnd()).not.toContain("\n");
    expect(JSON.parse(line)).toStrictEqual({ ...entry, method: "OTHER" });
    expect(JSON.parse(logLine({ ...entry, route: "run", method: "GET", error_id: null }))).toStrictEqual({ ...entry, route: "run", method: "GET", error_id: null });
    expect(JSON.parse(logLine({ ...entry, method: "DELETE" }))).toStrictEqual({ ...entry, method: "DELETE" });
  });
});
