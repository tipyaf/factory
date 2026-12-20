import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Problem } from "../../../src/spec/read.ts";
import * as sandboxed from "../../../src/loop/sandboxed.ts";
import * as sandbox from "../../../src/story/sandbox.ts";

interface Entry {
  readonly path: string;
  readonly type: "dir" | "file" | "link" | "other" | "missing" | "unreadable";
  readonly dev: number;
  readonly ino: number;
}

type Facts = Readonly<Record<string, readonly Entry[]>>;
type Kind = "plain" | "link" | "missing" | "unreadable";
type Repair = { readonly unlink: string } | { readonly rm: string };
type Change = { readonly problems: readonly Problem[]; readonly repairs: readonly Repair[]; readonly changed?: readonly string[] };

const { protectedState } = sandboxed as unknown as {
  readonly protectedState: (paths: readonly string[], writable: readonly string[]) => Promise<Facts>;
};

const { commandSandbox, destinationKinds, protectedChange } = sandbox as unknown as {
  readonly commandSandbox: (input: Record<string, unknown>) => { readonly argv?: readonly string[]; readonly problems?: readonly Problem[] };
  readonly destinationKinds: (facts: Facts) => Record<string, Kind>;
  readonly protectedChange: (before: Facts, after: Facts) => Change;
};

/** S-1's AC-1 (a): passing facts. */
const A = {
  bwrap: { path: "/usr/bin/bwrap", uid: 0, mode: 0o100755, file: true },
  socat: { path: "/usr/bin/socat", uid: 0, mode: 0o100755, file: true },
  version: "bubblewrap 0.9.0",
  probe: { code: 0, output: "n1\n", nonce: "n1" },
  agentTools: { bwrap: "/usr/bin/bwrap", socat: "/usr/bin/socat" },
};

describe("REQ-045/S-3 an lstat error on the way to a protected path", () => {
  it("REQ-045/S-3/AC-8 (d) a host folder under a folder that cannot be searched is unreadable, refused and seen as changed, never missing", async () => {
    expect(process.getuid?.(), "this test must not run as root").not.toBe(0);
    const w = await realpath(await mkdtemp(join(tmpdir(), "protected-state-")));
    const gate = join(w, "c/test/integration");
    const h = join(gate, "host");
    try {
      await mkdir(h, { recursive: true });
      await writeFile(join(h, "a.test.ts"), "ok\n");

      await chmod(gate, 0o000);
      const first = await protectedState([h], [w]);
      await chmod(gate, 0o755);
      expect(first[h]?.at(-1)?.type).toBe("unreadable");
      const kinds = destinationKinds(first);
      expect(kinds[h]).toBe("unreadable");
      const result = commandSandbox({
        platform: "linux",
        sandboxExec: false,
        linux: A,
        home: "/nohome",
        uid: 1000,
        workdir: w,
        readablePaths: [],
        writablePaths: [w],
        protectedPaths: [h],
        destinations: kinds,
        argv: ["true"],
        env: {},
        tempDir: join(w, "tmp"),
      });
      expect(result.argv).toBeUndefined();
      expect((result.problems ?? []).map((item) => item.code)).toContain("ENGINE_SANDBOX_PATH_UNSAFE");
      expect((result.problems ?? []).map((item) => item.message).join("\n")).toContain(h);

      const before = await protectedState([h], [w]);
      await chmod(gate, 0o000);
      const after = await protectedState([h], [w]);
      await chmod(gate, 0o755);
      const change = protectedChange(before, after);
      expect(change.problems.map((item) => item.code)).toEqual(["ENGINE_SANDBOX_PROTECTED_CHANGED"]);
      expect(change.problems[0]?.message).toContain(h);
      expect(change.repairs).toEqual([]);
      expect(change.changed).toEqual([h]);
    } finally {
      await chmod(gate, 0o755).catch(() => undefined);
      await rm(w, { recursive: true, force: true });
    }
  });
});
