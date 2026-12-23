import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runAgentOnce } from "../../../src/engine/claude-code-run.ts";
import type { EngineCall } from "../../../src/engine/start.ts";
import { problem } from "../../../src/spec/common.ts";
import type { RunnerKind } from "../../../src/story/runner-settings.ts";
import { fakeClaude, git, PROJECT_FILES, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const calls: { readonly kind: RunnerKind; readonly call: EngineCall }[] = [];

// No container can start here: the call that would start the engine is kept, and nothing starts.
vi.mock("../../../src/engine/start.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../../src/engine/start.ts")>();
  const startEngine: typeof real.startEngine = (kind, call) => {
    calls.push({ kind, call });
    return Promise.resolve({ ok: false, problems: [problem("NOT_STARTED", "kept by the test", 1)] });
  };
  return { ...real, startEngine };
});

const saved = { ...process.env };

afterEach(() => {
  calls.length = 0;
  for (const key of ["FX_CLAUDE_BIN", "FX_FAKE_CLAUDE"]) {
    if (saved[key] === undefined) Reflect.deleteProperty(process.env, key);
    else process.env[key] = saved[key];
  }
});

const PROJECT_FILE = ".factory/project.yaml";
/** The folder of the proxy's socket and of the kernel's files in a container. */
const KERNEL_FOLDER = "/run/factory";

interface Filesystem {
  readonly denyRead: readonly string[];
  readonly denyWrite: readonly string[];
}

/** What the engine's own sandbox refuses to the agent's commands, read in the arguments of the call. */
function filesystemOf(call: EngineCall): Filesystem {
  const { args } = call.invocation;
  const settings = JSON.parse(args[args.indexOf("--settings") + 1] ?? "") as { sandbox: { filesystem: Filesystem } };
  return settings.sandbox.filesystem;
}

describe("REQ-061/S-3 the invocation of a container run", () => {
  it("REQ-061/S-3 canary: hides the kernel's folder, with the proxy's socket, from the agent's commands", async () => {
    await withStoryRepo(async (repo) => {
      const workdir = join(repo.worktrees, "REQ-010-S-1");
      await git(["worktree", "add", "-q", "-b", "fx/REQ-010/S-1", workdir], repo.root);
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{}]);
      Object.assign(process.env, fake.env);
      const input = { agent: "developer", playbook: "You write code.", prompt: "Write the code.", writablePaths: ["packages/kernel/src/**"], readOnlyPaths: [], target: TARGET, step: "green", attempt: 1 };
      for (const kind of ["container", "direct"]) {
        await writeFile(join(repo.root, PROJECT_FILE), `${PROJECT_FILES[PROJECT_FILE] ?? ""}agents:\n  developer: { runner: ${kind} }\n`);
        const result = await runAgentOnce({ ...input, root: repo.root, workdir });
        expect(result.ok ? [] : result.problems.map((item) => item.code)).toEqual(["NOT_STARTED"]);
      }

      expect(calls.map((item) => item.kind)).toEqual(["container", "direct"]);
      const [container, direct] = calls.map((item) => filesystemOf(item.call));
      expect(container?.denyRead).toContain(KERNEL_FOLDER);
      expect(container?.denyWrite).toContain(KERNEL_FOLDER);
      // the control: the folder comes from the kind of the run
      expect(direct?.denyRead).not.toContain(KERNEL_FOLDER);
    });
  });
});
