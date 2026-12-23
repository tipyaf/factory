import { describe, expect, it } from "vitest";
import { egressFolderProblem, egressLine, judgeConnect, oldEgressLogs, publicAddress } from "../../../src/story/egress.ts";

const HOST = "api.anthropic.com";
const ALLOW = [{ host: HOST, port: 443 }];

describe("REQ-061/S-4 the requests the proxy accepts", () => {
  it("REQ-061/S-4/AC-2 accepts CONNECT to a pair of the list", () => {
    expect(judgeConnect({ method: "CONNECT", target: `${HOST}:443` }, ALLOW)).toEqual({ ok: true, host: HOST, port: 443 });
    const two = [...ALLOW, { host: "b.test", port: 8443 }];
    expect(judgeConnect({ method: "CONNECT", target: "b.test:8443" }, two)).toEqual({ ok: true, host: "b.test", port: 8443 });
    // The host of one pair with the port of the other is no pair of the list.
    expect(judgeConnect({ method: "CONNECT", target: "b.test:443" }, two)).toEqual({ ok: false, reason: "host", host: "b.test", port: 443 });
  });

  it("REQ-061/S-4/AC-2 canary: refuses every other request by its first reason, and names only a plain target", () => {
    const refused: readonly (readonly [string, string, string, string | null, number | null])[] = [
      // reason, method, target, then the host and the port of the refusal
      ["method", "GET", `${HOST}:443`, HOST, 443],
      ["method", "connect", `${HOST}:443`, HOST, 443],
      ["method", "GET", "1.2.3.4:443", null, null],
      ["method", "GET", "/", null, null],
      ["ip_literal", "CONNECT", "1.2.3.4:443", null, null],
      ["ip_literal", "CONNECT", "[::1]:443", null, null],
      ["malformed", "CONNECT", "API.ANTHROPIC.COM:443", null, null],
      ["malformed", "CONNECT", `${HOST}.:443`, null, null],
      ["malformed", "CONNECT", `user@${HOST}:443`, null, null],
      ["malformed", "CONNECT", `user:zz-token@${HOST}:443`, null, null],
      ["malformed", "CONNECT", `${HOST} :443`, null, null],
      ["malformed", "CONNECT", ` ${HOST}:443`, null, null],
      ["malformed", "CONNECT", `${HOST}:443\n`, null, null],
      ["malformed", "CONNECT", "api%2Eanthropic.com:443", null, null],
      ["malformed", "CONNECT", `${HOST}:0443`, null, null],
      ["malformed", "CONNECT", HOST, null, null],
      ["malformed", "CONNECT", "", null, null],
      ["host", "CONNECT", `x.${HOST}:443`, `x.${HOST}`, 443],
      ["host", "CONNECT", `${HOST}.evil.test:443`, `${HOST}.evil.test`, 443],
      ["host", "CONNECT", `${HOST}:80`, HOST, 80],
    ];
    for (const [reason, method, target, host, port] of refused) {
      expect(judgeConnect({ method, target }, ALLOW), `${method} ${JSON.stringify(target)}`).toEqual({ ok: false, reason, host, port });
    }
    expect(judgeConnect({ method: "CONNECT", target: `${HOST}:443` }, [])).toEqual({ ok: false, reason: "host", host: HOST, port: 443 });
  });
});

const PUBLIC = [
  "8.8.8.8",
  "2606:4700:4700::1111",
  "2001:4860:4860:0:0:0:0:8888",
  // the neighbours of the special ranges
  "1.0.0.0",
  "9.255.255.255",
  "11.0.0.0",
  "100.63.255.255",
  "100.128.0.0",
  "126.255.255.255",
  "128.0.0.0",
  "169.253.255.255",
  "169.255.0.0",
  "172.15.255.255",
  "172.32.0.0",
  "192.167.255.255",
  "192.169.0.0",
  "198.17.255.255",
  "198.20.0.0",
  "223.255.255.255",
];

const SPECIAL = [
  // this network, private, shared, loopback, link-local
  "0.0.0.0",
  "0.255.255.255",
  "10.0.0.0",
  "10.255.255.255",
  "172.16.0.0",
  "172.31.255.255",
  "192.168.0.0",
  "192.168.255.255",
  "100.64.0.0",
  "100.127.255.255",
  "127.0.0.1",
  "127.255.255.255",
  "169.254.0.0",
  "169.254.169.254",
  // documentation, benchmark, multicast, reserved
  "192.0.2.1",
  "198.51.100.1",
  "203.0.113.1",
  "198.18.0.0",
  "198.19.255.255",
  "224.0.0.0",
  "239.255.255.255",
  "240.0.0.0",
  "255.255.255.255",
  // IPv6: unspecified, loopback, private, link-local, multicast, outside 2000::/3
  "::",
  "::1",
  "fc00::1",
  "fd00::1",
  "fe80::1",
  "ff02::1",
  "1fff::1",
  "4000::1",
  // mapped and translated IPv4, Teredo, 6to4, documentation
  "::ffff:8.8.8.8",
  "::ffff:808:808",
  "64:ff9b::808:808",
  "2001::1",
  "2001:0:808:808::1",
  "2002:808:808::1",
  "2001:db8::1",
  "2001:0DB8:0:0:0:0:0:1",
  // no address at all
  "",
  HOST,
];

const RUN = "fx-0123456789ab-20261223t101112345z-89abcdef";
const AT = "2026-12-23T10:11:12.345Z";
const SECRET = "zz-secret";

function mask(text: string): string {
  return text.replaceAll(SECRET, "masked");
}

/** The name of a log whose run started at `stamp`. */
function log(stamp: string): string {
  return `fx-0123456789ab-${stamp}-89abcdef.jsonl`;
}

describe("REQ-061/S-4 the addresses and the log of the proxy", () => {
  it("REQ-061/S-4/AC-3 canary: only an address outside every special range is public", () => {
    expect(PUBLIC.filter((address) => !publicAddress(address))).toEqual([]);
    expect(SPECIAL.filter((address) => publicAddress(address))).toEqual([]);
  });

  it("REQ-061/S-4/AC-3 canary: writes six keys and no secret, and allows nothing once 10,000 lines are written", () => {
    const host = `${SECRET}.test`;
    const line = (reason: "host" | null, lines: number, given: string | null = host): { allowed: boolean; line: unknown } => {
      const result = egressLine({ at: AT, run: RUN, host: given, port: given === null ? null : 443, reason, lines }, mask);
      expect(result.line ?? "").not.toContain(SECRET);
      return { allowed: result.allowed, line: result.line === null ? null : (JSON.parse(result.line) as unknown) };
    };
    const base = { at: AT, run: RUN, host: "masked.test", port: 443 };
    for (const lines of [0, 9_999]) {
      expect(line(null, lines), String(lines)).toEqual({ allowed: true, line: { ...base, allowed: true, reason: null } });
      expect(line("host", lines), String(lines)).toEqual({ allowed: false, line: { ...base, allowed: false, reason: "host" } });
    }
    expect(line("host", 0, null)).toEqual({ allowed: false, line: { ...base, host: null, port: null, allowed: false, reason: "host" } });
    for (const reason of [null, "host"] as const) {
      expect(line(reason, 10_000), String(reason)).toEqual({ allowed: false, line: { ...base, allowed: false, reason: "limit" } });
      expect(line(reason, 10_001), String(reason)).toEqual({ allowed: false, line: null });
    }
  });

  it("REQ-061/S-4/AC-3 calls old only the log of a run of more than 30 days", () => {
    const old = [log("20261122t101112345z"), log("20261123t101112344z"), log("20251223t101112345z")];
    const kept = [
      log("20261124t101112345z"),
      // 30 days exactly
      log("20261123t101112345z"),
      "fx-0123456789ab-89abcdef.jsonl",
      "notes-20200101.jsonl",
      log("20200101t101112345z").replace(".jsonl", ".json"),
      `${log("20200101t101112345z")}.bak`,
      `../${log("20200101t101112345z")}`,
      `my-${log("20200101t101112345z")}`,
    ];
    expect(oldEgressLogs([...kept, ...old], AT)).toEqual(old);
  });
});

describe("REQ-061/S-4 the folder of the log", () => {
  it("REQ-061/S-4 canary: a link, another kind of file, another user's folder and one that others can write are refused", () => {
    const own = { kind: "directory", uid: 501, mode: 0o40700 } as const;
    const unsafe = [{ ...own, kind: "link" }, { ...own, kind: "other" }, { ...own, uid: 502 }, { ...own, mode: 0o40702 }] as const;
    for (const folder of [".fx", ".fx/egress"] as const) {
      expect(egressFolderProblem(folder, own, 501), folder).toBeNull();
      for (const entry of unsafe) expect(egressFolderProblem(folder, entry, 501)?.code, JSON.stringify([folder, entry])).toBe("CONTAINER_PROXY");
    }
    // only the log's own folder refuses the group: a umask of 002 leaves `.fx` group-writable
    const group = { ...own, mode: 0o40770 };
    expect([egressFolderProblem(".fx", group, 501), egressFolderProblem(".fx/egress", group, 501)?.code]).toEqual([null, "CONTAINER_PROXY"]);
  });
});
