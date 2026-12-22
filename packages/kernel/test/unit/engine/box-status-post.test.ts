import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { postStatus } from "../../../src/engine/box-status.ts";

const REPO = { owner: "tipyaf", repo: "factory" };
const SHA = "0123456789abcdef0123456789abcdef01234567";
const TOKEN = `github_pat_${"A".repeat(82)}`;
const STATUS = { state: "success", context: "factory-box/gate", description: "6 checks passed on main 5823561" } as const;

const MOVED_ENV: Readonly<Record<string, string>> = {
  FX_STATUS_TOKEN: "/x/token",
  FX_STATUS_TOKEN_PATH: "/x/token",
  GITHUB_TOKEN: `github_pat_${"E".repeat(30)}`,
  GITHUB_API_URL: "http://127.0.0.1:9",
  FX_STATUS_API: "http://127.0.0.1:9",
};

describe("the status constants", () => {
  const saved = new Map<string, string | undefined>();

  beforeEach(() => {
    for (const [key, value] of Object.entries(MOVED_ENV)) {
      saved.set(key, process.env[key]);
      process.env[key] = value;
    }
    vi.resetModules();
  });

  afterEach(() => {
    for (const [key, value] of saved) {
      if (value === undefined) Reflect.deleteProperty(process.env, key);
      else process.env[key] = value;
    }
    saved.clear();
  });

  it("REQ-048/S-2/AC-3 keeps the token path and the API host whatever the environment holds", async () => {
    const module = await import("../../../src/check/box-status.ts");
    expect(module.STATUS_TOKEN_PATH).toBe("/etc/factory-box/secrets/status-token");
    expect(module.STATUS_TOKEN_FROM).toBe("/etc");
    expect(module.STATUS_API).toBe("https://api.github.com");
    const result = module.statusRequest(
      { owner: "tipyaf", repo: "factory" },
      "a".repeat(40),
      { state: "pending", context: "factory-box/gate", description: "running" },
      TOKEN,
    ) as Record<string, unknown>;
    expect(result["problems"]).toBeUndefined();
    expect(result["url"]).toBe(`https://api.github.com/repos/tipyaf/factory/statuses/${"a".repeat(40)}`);
    const headers = (result["init"] as { readonly headers: Record<string, string> }).headers;
    expect(headers["authorization"]).toBe(`Bearer ${TOKEN}`);
    expect(headers["authorization"]).not.toContain("E".repeat(30));
  });
});

interface Call {
  readonly url: string;
  readonly init: RequestInit;
}

/** A stub `fetch` that records its calls, checks redirects are refused, and answers `status` or throws. */
function stubFetch(answer: number | "throw"): { readonly calls: Call[]; readonly fetchFn: typeof fetch } {
  const calls: Call[] = [];
  const fetchFn = ((url: string, init: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    expect(init.redirect).toBe("error");
    if (answer === "throw") return Promise.reject(new TypeError("fetch failed: redirect mode is set to error"));
    return Promise.resolve(new Response(`{"message":"leaked ${TOKEN}"}`, { status: answer }));
  }) as unknown as typeof fetch;
  return { calls, fetchFn };
}

/** The problems as code and message only. */
function plain(result: unknown): readonly object[] {
  const problems = ((result as Record<string, unknown>)["problems"] ?? []) as readonly {
    readonly code: string;
    readonly message: string;
  }[];
  return problems.map((problem) => ({ code: problem.code, message: problem.message }));
}

describe("postStatus", () => {
  it("REQ-048/S-2/AC-4 posts once the exact request and gives ok on a 2xx answer", async () => {
    const { calls, fetchFn } = stubFetch(201);
    expect(await postStatus(REPO, SHA, STATUS, TOKEN, fetchFn)).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`https://api.github.com/repos/tipyaf/factory/statuses/${SHA}`);
    expect(calls[0]?.init).toEqual({
      method: "POST",
      redirect: "error",
      headers: {
        authorization: `Bearer ${TOKEN}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "content-type": "application/json",
        "user-agent": "factory-box-ci",
      },
      body: '{"state":"success","context":"factory-box/gate","description":"6 checks passed on main 5823561"}',
    });
  });

  it("REQ-048/S-2/AC-4 names a refused answer or an unreachable API without retry and without the token", async () => {
    const refused = stubFetch(403);
    const refusedResult = await postStatus(REPO, SHA, STATUS, TOKEN, refused.fetchFn);
    expect(plain(refusedResult)).toEqual([{ code: "BOX_STATUS_POST", message: "the status API answered 403" }]);
    expect(refused.calls).toHaveLength(1);
    const thrown = stubFetch("throw");
    const thrownResult = await postStatus(REPO, SHA, STATUS, TOKEN, thrown.fetchFn);
    expect(plain(thrownResult)).toEqual([{ code: "BOX_STATUS_POST", message: "the status API could not be reached" }]);
    expect(thrown.calls).toHaveLength(1);
    expect(JSON.stringify([refusedResult, thrownResult])).not.toContain("github_pat_");
  });
});
