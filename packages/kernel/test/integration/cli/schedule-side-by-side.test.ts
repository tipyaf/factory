import { mkdir, writeFile } from "node:fs/promises";
import { basename, delimiter, join } from "node:path";
import { describe, expect, it } from "vitest";
import { runSchedule } from "../../../src/loop/schedule-run.ts";
import { REQUEST_TEXT, withArchitectRepo } from "../../support/architect-repo.ts";
import { realGit } from "../../support/failing-git.ts";
import { plans } from "../../support/new-request.ts";
import { BACKLOG, type FakeChild, fakePorts, landOnBranch, PROJECT, requestOf, RUNS, STEPS, withRunRepo } from "../../support/schedule-run.ts";
import { GATES, put, text } from "../../support/schedule-state.ts";
import { tableEnv } from "../../support/signals.ts";
import { fakeClaude, fx, git, jsonLines } from "../../support/story-repo.ts";

const AMENDMENTS = ".factory/state/amendments.jsonl";
const [ONE, TWO] = ["REQ-011", "REQ-012"] as const;
const BOTH = [ONE, TWO];

/** Adds a bug that changes no screen and has no story: its next stage is the breakdown. */
async function addBug(root: string, request: string): Promise<void> {
  const bug = REQUEST_TEXT.replace("id: REQ-010", `id: ${request}`).replace("type: feature", "type: bug\nscreens: unchanged");
  await put(root, `.factory/requests/${request}/request.md`, bug);
}

interface Planners {
  readonly env: Readonly<Record<string, string>>;
  /** The working folder of each planner run so far. */
  folders(): Promise<string[]>;
}

/** An engine for the planners of both requests: a run waits until both have started, for a minute at most, and else fails. */
async function planners(dir: string): Promise<Planners> {
  const marks = join(dir, "marks");
  await mkdir(marks, { recursive: true });
  const fakes = await Promise.all(BOTH.map((id) => fakeClaude(join(dir, id), [plans(id)])));
  const bin = join(dir, "claude");
  const script = [
    "#!/bin/sh",
    `case "$PWD" in *${TWO}*) id=${TWO} ;; *) id=${ONE} ;; esac`,
    `export FX_FAKE_CLAUDE='${dir}'/$id/scenario.json`,
    'case " $* " in *" --version "*) ;; *)',
    `  : > '${marks}'/$id`,
    "  tries=0",
    `  while [ ! -e '${marks}/${ONE}' ] || [ ! -e '${marks}/${TWO}' ]; do`,
    "    tries=$((tries+1))",
    '    [ "$tries" -gt 600 ] && exit 1',
    "    sleep 0.1",
    "  done ;;",
    "esac",
    `exec '${dir}'/$id/claude "$@"`,
    "",
  ];
  await writeFile(bin, script.join("\n"), { mode: 0o755 });
  return {
    env: { FX_CLAUDE_BIN: bin },
    folders: async () => (await Promise.all(fakes.map((fake) => fake.calls()))).flat().flatMap((call) => ("prompt" in call ? [String(call["cwd"])] : [])),
  };
}

/**
 * A `git` whose first `worktree add` for the planner of TWO stops where git is open to a race: its branch is made and its
 * entry in the list of worktrees is still empty. It goes on after five seconds, or fails as git does once the entry is
 * gone. The planner of ONE ends only once that add has stopped, so that the removal of its worktree comes meanwhile.
 * Every other call, the `prune` that takes the entry away included, is the real git.
 */
async function slowAdd(dir: string, root: string): Promise<Readonly<Record<string, string>>> {
  await mkdir(dir, { recursive: true });
  for (const id of BOTH) await fakeClaude(join(dir, id), [plans(id)]);
  const stopped = join(dir, "add-stopped");
  const entry = join(root, ".git", "worktrees", `${TWO}-planner`);
  const program = [
    "#!/bin/sh",
    `case " $* " in *" worktree add "*${TWO}-planner*)`,
    `  if [ ! -e '${stopped}' ]; then`,
    `    mkdir -p '${entry}'`,
    `    : > '${stopped}'`,
    "    tries=0",
    `    while [ -d '${entry}' ] && [ "$tries" -lt 50 ]; do`,
    "      tries=$((tries+1))",
    "      sleep 0.1",
    "    done",
    `    if ! rmdir '${entry}' 2>/dev/null; then`,
    `      '${realGit()}' branch fx/${TWO}/planner main`,
    `      echo "fatal: could not open '.git/worktrees/${TWO}-planner/gitdir' for writing: No such file or directory" >&2`,
    "      exit 128",
    "    fi",
    "  fi ;;",
    "esac",
    `exec '${realGit()}' "$@"`,
    "",
  ];
  await writeFile(join(dir, "git"), program.join("\n"), { mode: 0o755 });
  const engine = [
    "#!/bin/sh",
    `case "$PWD" in *${TWO}*) id=${TWO} ;; *) id=${ONE} ;; esac`,
    `export FX_FAKE_CLAUDE='${dir}'/$id/scenario.json`,
    `case "$id $* " in ${TWO}*|*" --version "*) ;; *)`,
    "  tries=0",
    `  while [ ! -e '${stopped}' ]; do`,
    "    tries=$((tries+1))",
    '    [ "$tries" -gt 600 ] && exit 1',
    "    sleep 0.1",
    "  done ;;",
    "esac",
    `exec '${dir}'/$id/claude "$@"`,
    "",
  ];
  await writeFile(join(dir, "claude"), engine.join("\n"), { mode: 0o755 });
  return { FX_CLAUDE_BIN: join(dir, "claude"), PATH: `${dir}${delimiter}${process.env["PATH"] ?? ""}` };
}

/** What a record file says of both requests, in the order of the requests. */
async function recordsOf(root: string, file: string, fields: readonly string[], step?: string): Promise<unknown[][]> {
  const records = (await jsonLines(root, file)).filter((record) => step === undefined || record["step"] === step);
  return records.map((record) => ["target", ...fields].map((field) => record[field])).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
}

describe("fx schedule run with two requests at their breakdown", () => {
  it("REQ-083/S-3/AC-3 runs both planners at once, and each breakdown is written and amended with its own records, run id and worktree", { timeout: 240_000 }, async () => {
    await withArchitectRepo(async ({ root, parent }) => {
      await put(root, PROJECT, `${await text(root, PROJECT)}scheduler:\n  max_parallel: 2\n`);
      await git(["add", PROJECT], root);
      await git(["commit", "-q", "-m", "a ceiling of 2"], root);
      for (const id of BOTH) await addBug(root, id);
      await put(root, BACKLOG, `format: 1\norder: [${BOTH.join(", ")}]\n`);
      const engine = await planners(join(parent, "engine"));

      const result = await fx(["schedule", "run", "--max-starts", "2"], root, { ...tableEnv(), ...engine.env });

      const said = result.stdout + result.stderr;
      expect(await recordsOf(root, STEPS, ["stage", "reason"], "schedule_ended"), said).toEqual(BOTH.map((id) => [id, "breakdown", "done"]));
      expect(await recordsOf(root, STEPS, ["stage"], "scheduled")).toEqual(BOTH.map((id) => [id, "breakdown"]));
      for (const step of ["breakdown_written", "breakdown_gated"]) expect(await recordsOf(root, STEPS, ["result"], step), step).toEqual(BOTH.map((id) => [id, "pass"]));
      expect(await recordsOf(root, GATES, ["stage", "result"])).toEqual(BOTH.map((id) => [id, "breakdown", "pass"]));
      expect(await recordsOf(root, AMENDMENTS, ["breakdown"])).toEqual(BOTH.map((id) => [id, true]));
      expect(await recordsOf(root, RUNS, ["agent"])).toEqual(BOTH.map((id) => [id, "planner"]));
      expect(new Set((await jsonLines(root, RUNS)).map((run) => run["run_id"])).size).toBe(2);
      expect((await engine.folders()).map((folder) => basename(folder)).sort()).toEqual(BOTH.map((id) => `${id}-planner`));

      for (const id of BOTH) {
        const path = `.factory/requests/${id}/breakdown.md`;
        const written = await text(root, path);
        expect(written).toContain(`request: ${id}`);
        expect(await git(["show", `fx/${id}/integration:${path}`], root)).toBe(written.trim());
      }
    }, null);
  });
});

describe("runSchedule beside a breakdown that runs", () => {
  it("REQ-083/S-3/AC-5 starts the second command of a request while the breakdown of another still runs", { timeout: 120_000 }, async () => {
    await withRunRepo(
      async ({ root }) => {
        await addBug(root, ONE);
        await put(root, BACKLOG, `format: 1\norder: [${ONE}, REQ-010]\n`);
        const start = performance.now();
        let breakdown: FakeChild | undefined;
        /** Each command, with whether the breakdown ran when it started. */
        const seen: { readonly command: string; readonly beside: boolean }[] = [];
        const h = fakePorts(root, {
          onSpawn: (child) => {
            const { argv } = child.call;
            seen.push({ command: argv.join(" "), beside: breakdown !== undefined && !breakdown.ended });
            if (requestOf(argv) === ONE) {
              breakdown = child;
              return;
            }
            const first = seen.filter((item) => item.command.endsWith("REQ-010")).length === 1;
            child.end(first ? { exit: 0 } : { exit: 1 }, first ? () => landOnBranch(root, "REQ-010") : undefined);
            if (!first) breakdown?.end({ exit: 1 });
          },
          // A scheduler that holds the second command back would wait for ever.
          onSleep: () => {
            if (performance.now() - start > 30_000) breakdown?.end({ exit: 1 });
          },
        });

        await runSchedule(root, h.options(), h.ports, h.print);

        expect(seen, h.lines.join("\n")).toEqual([
          { command: `spec breakdown ${ONE} --ask`, beside: false },
          { command: "request run REQ-010", beside: true },
          { command: "request accept REQ-010", beside: true },
        ]);
      },
      { ceiling: 2 },
    );
  });
});

describe("fx schedule run with a worktree removed while another is made", () => {
  it("REQ-083/S-3/AC-3 writes both breakdowns when one planner removes its worktree while git makes the worktree of the other", { timeout: 240_000 }, async () => {
    await withArchitectRepo(async ({ root, parent }) => {
      await put(root, PROJECT, `${await text(root, PROJECT)}scheduler:\n  max_parallel: 2\n`);
      await git(["add", PROJECT], root);
      await git(["commit", "-q", "-m", "a ceiling of 2"], root);
      for (const id of BOTH) await addBug(root, id);
      await put(root, BACKLOG, `format: 1\norder: [${BOTH.join(", ")}]\n`);
      const env = await slowAdd(join(parent, "slow"), root);

      const result = await fx(["schedule", "run", "--max-starts", "2"], root, { ...tableEnv(), ...env });

      const written = (await jsonLines(root, STEPS)).filter((record) => record["step"] === "breakdown_written");
      expect(written.flatMap((record) => record["problems"] ?? []), result.stdout + result.stderr).toEqual([]);
      expect(await recordsOf(root, STEPS, ["stage", "reason"], "schedule_ended")).toEqual(BOTH.map((id) => [id, "breakdown", "done"]));
      for (const id of BOTH) expect(await text(root, `.factory/requests/${id}/breakdown.md`)).toContain(`request: ${id}`);
    }, null);
  });
});
