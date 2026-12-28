import { describe, expect, it } from "vitest";
import {
  fileVerdict,
  folderVerdict,
  LEASE_RENEW_MS,
  LEASE_TTL_MS,
  leaseVerdict,
  ownerAlive,
  parseLease,
  TAKEOVER_STALE_MS,
  takeoverStale,
} from "../../../src/story/schedule-lease.ts";
import type { ProcessFact } from "../../../src/story/live-run.ts";

const NOW = 1_700_000_000_000;
const TOKEN = "0123456789abcdef0123456789abcdef";
const STARTED_AT = "2023-11-14T22:13:20.000Z";
const VALID = { format: 1, token: TOKEN, pid: 4242, host: "h1", startedAt: STARTED_AT };
const OWNER = 1000;

function leaseText(fields: Record<string, unknown>): string {
  return JSON.stringify(fields);
}

function validLease(): NonNullable<ReturnType<typeof parseLease>> {
  const lease = parseLease(leaseText(VALID));
  if (lease === undefined) throw new Error("the valid lease text did not parse");
  return lease;
}

describe("schedule lease rules", () => {
  it("REQ-033/S-4/AC-1 constants: TTL 120 000 ms, renewal 30 000 ms, takeover staleness 10 000 ms", () => {
    expect(LEASE_TTL_MS).toBe(120_000);
    expect(LEASE_RENEW_MS).toBe(30_000);
    expect(TAKEOVER_STALE_MS).toBe(10_000);
  });

  it("REQ-033/S-4/AC-1 parseLease reads a valid lease into its fields", () => {
    const lease = parseLease(leaseText(VALID));
    expect(lease).toBeDefined();
    expect(lease?.token).toBe(TOKEN);
    expect(lease?.pid).toBe(4242);
    expect(lease?.host).toBe("h1");
    expect(lease?.startedAt).toBe(STARTED_AT);
  });

  it("REQ-033/S-4/AC-1 parseLease gives undefined for another format, a short token, pid 0, an empty host, not JSON and the empty text", () => {
    const texts = [
      leaseText({ ...VALID, format: 2 }),
      leaseText({ ...VALID, token: TOKEN.slice(1) }),
      leaseText({ ...VALID, pid: 0 }),
      leaseText({ ...VALID, host: "" }),
      "not json",
      "",
    ];
    expect(texts.map((text) => parseLease(text))).toEqual([undefined, undefined, undefined, undefined, undefined, undefined]);
    const notIso = ["Tue, 14 Nov 2023 22:13:20 GMT", "Nov 14 2023", "1"];
    expect(notIso.map((startedAt) => parseLease(leaseText({ ...VALID, startedAt })))).toEqual([undefined, undefined, undefined]);
  });

  it("REQ-033/S-4/AC-1 leaseVerdict of a lease without a start time: live until the TTL with a live owner, stale after it or with a dead owner", () => {
    const lease = validLease();
    const pairs: readonly (readonly [boolean, number])[] = [
      [true, 10_000],
      [true, 120_000],
      [true, 120_001],
      [false, 1],
      [true, -5_000],
    ];
    const verdicts = pairs.map(([alive, age]) => leaseVerdict({ lease, modifiedAt: NOW - age, now: NOW, alive }));
    expect(verdicts).toEqual(["live", "live", "stale", "stale", "live"]);
  });

  it("REQ-033/S-4/AC-1 leaseVerdict of a lease that does not parse: starting until the TTL, stale after it", () => {
    const verdicts = [1_000, 120_000, 120_001].map((age) =>
      leaseVerdict({ lease: undefined, modifiedAt: NOW - age, now: NOW, alive: true }),
    );
    expect(verdicts).toEqual(["starting", "starting", "stale"]);
  });

  it("REQ-033/S-4/AC-1 ownerAlive probes the pid of this host only", () => {
    const lease = validLease();
    const calls: number[] = [];
    const recording = (pid: number): boolean => {
      calls.push(pid);
      return false;
    };
    expect(ownerAlive({ lease, host: "h1", probe: () => false })).toBe(false);
    expect(ownerAlive({ lease, host: "h1", probe: () => true })).toBe(true);
    expect(ownerAlive({ lease: { ...lease, host: "h2" }, host: "h1", probe: recording })).toBe(true);
    expect(calls).toEqual([]);
  });
});

/** A holder is a pid and its start time (REQ-074/S-4). */
describe("leaseVerdict of a holder", () => {
  const START = "Mon Dec 28 10:00:00 2026";
  const MATCH: ProcessFact = { exists: true, start: START };
  const OTHER: ProcessFact = { exists: true, start: "Tue Dec 29 08:30:00 2026" };
  const GONE: ProcessFact = { exists: false, start: null };
  const UNREAD: ProcessFact = { exists: true, start: null };

  /**
   * The verdicts on a lease 1 second and 10 minutes old, judged on the host `h1`. `fact` is what the process table says of its
   * pid, `alive` the answer of today: the pid answers, and always for another host.
   */
  function verdicts(fields: { readonly host?: string; readonly start?: string }, fact: ProcessFact): string[] {
    const lease = parseLease(leaseText({ ...VALID, ...fields }));
    if (lease === undefined) throw new Error("the lease text did not parse");
    return [1_000, 600_000].map((age) => {
      const alive = lease.host === "h1" ? fact.exists : true;
      const input = { lease, modifiedAt: NOW - age, now: NOW, alive, host: "h1", fact };
      return leaseVerdict(input);
    });
  }

  it("REQ-074/S-4/AC-1 a pid with its start time is live at any age and on any host name; without a start time the age counts", () => {
    expect(verdicts({ start: START }, MATCH)).toEqual(["live", "live"]);
    expect(verdicts({ start: START, host: "h2" }, MATCH)).toEqual(["live", "live"]);
    expect(verdicts({}, MATCH)).toEqual(["live", "stale"]);
    expect(verdicts({ host: "h2" }, MATCH)).toEqual(["live", "stale"]);
  });

  it("REQ-074/S-4/AC-1 another start time or no such pid is stale at any age; on another host the age counts", () => {
    for (const fact of [OTHER, GONE]) {
      expect(verdicts({ start: START }, fact)).toEqual(["stale", "stale"]);
      expect(verdicts({ start: START, host: "h2" }, fact)).toEqual(["live", "stale"]);
    }
    expect(verdicts({}, GONE)).toEqual(["stale", "stale"]);
  });

  it("REQ-074/S-4/AC-1 when the table cannot be read, a lease with a start time whose pid answers is live at any age", () => {
    expect(verdicts({ start: START }, UNREAD)).toEqual(["live", "live"]);
    expect(verdicts({ start: START, host: "h2" }, UNREAD)).toEqual(["live", "live"]);
    expect(verdicts({ start: START }, GONE)).toEqual(["stale", "stale"]);
    expect(verdicts({}, UNREAD)).toEqual(["live", "stale"]);
  });
});

describe("schedule path verdicts", () => {
  it("REQ-033/S-4/AC-2 folderVerdict accepts the user's private or read-only folders", () => {
    expect(folderVerdict({ kind: "directory", uid: OWNER, mode: 0o700 }, OWNER)).toBe("ok");
    expect(folderVerdict({ kind: "directory", uid: OWNER, mode: 0o755 }, OWNER)).toBe("ok");
  });

  it("REQ-033/S-4/AC-2 folderVerdict refuses a writable folder, a link, a file and a foreign owner", () => {
    expect(folderVerdict({ kind: "directory", uid: OWNER, mode: 0o775 }, OWNER)).toBe("writable");
    expect(folderVerdict({ kind: "directory", uid: OWNER, mode: 0o777 }, OWNER)).toBe("writable");
    expect(folderVerdict({ kind: "link", uid: OWNER, mode: 0o755 }, OWNER)).toBe("link");
    expect(folderVerdict({ kind: "file", uid: OWNER, mode: 0o600 }, OWNER)).toBe("not-directory");
    expect(folderVerdict({ kind: "directory", uid: 1001, mode: 0o700 }, OWNER)).toBe("foreign-owner");
  });

  it("REQ-033/S-4/AC-2 fileVerdict accepts the user's own single-linked regular file, with or without the expected identity", () => {
    expect(fileVerdict({ kind: "file", nlink: 1, uid: OWNER, dev: 7, ino: 99 }, OWNER)).toBe("ok");
    expect(fileVerdict({ kind: "file", nlink: 1, uid: OWNER, dev: 7, ino: 99 }, OWNER, { dev: 7, ino: 99 })).toBe("ok");
  });

  it("REQ-033/S-4/AC-2 fileVerdict refuses a link, a directory, a second link, a foreign owner and another file", () => {
    expect(fileVerdict({ kind: "link", nlink: 1, uid: OWNER, dev: 7, ino: 99 }, OWNER)).toBe("not-regular");
    expect(fileVerdict({ kind: "directory", nlink: 1, uid: OWNER, dev: 7, ino: 99 }, OWNER)).toBe("not-regular");
    expect(fileVerdict({ kind: "file", nlink: 2, uid: OWNER, dev: 7, ino: 99 }, OWNER)).toBe("linked");
    expect(fileVerdict({ kind: "file", nlink: 1, uid: 1001, dev: 7, ino: 99 }, OWNER)).toBe("foreign-owner");
    expect(fileVerdict({ kind: "file", nlink: 1, uid: OWNER, dev: 7, ino: 99 }, OWNER, { dev: 7, ino: 100 })).toBe("replaced");
  });

  it("REQ-033/S-4/AC-2 takeoverStale only after more than 10 000 ms", () => {
    expect(takeoverStale(NOW - 1_000, NOW)).toBe(false);
    expect(takeoverStale(NOW - 10_000, NOW)).toBe(false);
    expect(takeoverStale(NOW - 10_001, NOW)).toBe(true);
  });
});
