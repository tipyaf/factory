import { describe, expect, it } from "vitest";
import { readProfileChecks } from "../../../src/story/green.ts";
import { requestCheckRecord } from "../../../src/story/request.ts";

const AT = "2026-12-07T10:00:00.000Z";
const HEAD = "0123456789abcdef0123456789abcdef01234567";

describe("REQ-022/S-2 the profile's request checks and the check record", () => {
  it("REQ-022/S-2/AC-1 reads only the request checks with a text id and check", () => {
    const data = { request_checks: [{ id: "mutation-dry-run", check: "pnpm mutation --dry-run" }, { check: "x" }] };
    expect(readProfileChecks(data).requestChecks).toEqual([{ id: "mutation-dry-run", check: "pnpm mutation --dry-run" }]);
    expect(readProfileChecks({ rules: [{ id: "CODE-001", check: "tsc" }] }).requestChecks).toEqual([]);
  });

  it("REQ-022/S-2/AC-1 a failed check makes a failed request_checked record", () => {
    const record = requestCheckRecord({
      at: AT,
      level: "L0",
      request: "REQ-010",
      head: HEAD,
      checks: [
        { name: "unit tests", ok: true },
        { name: "coverage", ok: false },
      ],
    });
    expect(record).toEqual({
      at: AT,
      level: "L0",
      target: "REQ-010",
      step: "request_checked",
      head: HEAD,
      result: "fail",
      checks: [
        { name: "unit tests", ok: true },
        { name: "coverage", ok: false },
      ],
    });
  });

  it("REQ-022/S-2/AC-1 every check passed makes a passed record", () => {
    const record = requestCheckRecord({ at: AT, level: "L0", request: "REQ-010", head: HEAD, checks: [{ name: "unit tests", ok: true }] });
    expect(record.result).toBe("pass");
  });
});
