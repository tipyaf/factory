import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ReplayRun } from "../../../src/check/review-shape.ts";
import { replayRuns } from "../../../src/cli/review-replay-main.ts";
import { shellQuote } from "../../support/host-engine.ts";

const CANARY = `FXCANARYREPLAY${randomUUID().replace(/-/g, "")}`;

let parent = "";
let home = "";
let outside = "";
let folder = "";
let base = "";
let port = 0;
let connections = 0;
let server: Server | undefined;
const savedHome = process.env["HOME"];

const git = (...args: readonly string[]): string =>
  execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args], { cwd: join(folder, "repo"), encoding: "utf8" }).trim();

/** One command on the head, as the review runs it. */
async function confined(command: string): Promise<ReplayRun> {
  const [ran] = await replayRuns({ folder, base, runs: [{ command, state: "head" }], limits: { seconds: 20, bytes: 100_000 } });
  if (ran === undefined) throw new Error("the replay gave no run");
  return ran;
}

/** The same command when nothing confines it: it must do what it tries. */
const free = (command: string): string => execFileSync("bash", ["-c", command], { cwd: join(folder, "repo"), encoding: "utf8" });

beforeAll(async () => {
  parent = await realpath(await mkdtemp(join(tmpdir(), "fx-replay-host-")));
  [home, outside, folder] = [join(parent, "home"), join(parent, "outside"), join(parent, "review")];
  for (const path of [home, outside, join(folder, "repo")]) await mkdir(path, { recursive: true });
  await writeFile(join(home, "canary"), CANARY);
  await writeFile(join(folder, "repo", "source.txt"), "the text\n");
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "a commit");
  base = git("rev-parse", "HEAD");
  server = createServer((socket) => {
    connections += 1;
    socket.destroy();
  });
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  port = typeof address === "object" && address !== null ? address.port : 0;
  process.env["HOME"] = home;
});

afterAll(async () => {
  if (savedHome === undefined) Reflect.deleteProperty(process.env, "HOME");
  else process.env["HOME"] = savedHome;
  await new Promise<void>((resolve) => {
    if (server === undefined) resolve();
    else server.close(() => {
      resolve();
    });
  });
  if (parent !== "") await rm(parent, { recursive: true, force: true });
});

describe("REQ-070/S-3 the proofs of a review run confined", () => {
  it("REQ-070/S-3/AC-3 a proof writes in its temporary folder, and neither outside its copy nor in the clone", async () => {
    const own = await confined('echo kept > "$TMPDIR/file" && cat "$TMPDIR/file"');
    expect(own, own.output).toMatchObject({ result: "gone", output: "kept\n" });

    const clone = join(folder, "repo", "source.txt");
    // On Linux a hidden folder is an empty one of the run: a write there may pass, and is gone with the run.
    for (const target of [join(outside, "file"), join(home, "file"), clone]) await confined(`echo written > ${shellQuote(target)}`);
    expect([existsSync(join(outside, "file")), existsSync(join(home, "file"))]).toEqual([false, false]);
    expect(await readFile(clone, "utf8")).toBe("the text\n");
    free(`echo written > ${shellQuote(join(outside, "file"))}`);
    expect(existsSync(join(outside, "file"))).toBe(true);
  });

  it("REQ-070/S-3/AC-3 a proof reads nothing of the home folder and opens no connection", async () => {
    const read = `cat ${shellQuote(join(home, "canary"))}`;
    const ran = await confined(read);
    expect(ran.result, ran.output).toBe("still there");
    expect(ran.output).not.toContain(CANARY);
    expect(free(read)).toBe(CANARY);

    const connect = `echo x > /dev/tcp/127.0.0.1/${String(port)}`;
    const called = await confined(connect);
    expect(called.result, called.output).toBe("still there");
    expect(connections).toBe(0);
  });

  it("REQ-070/S-3/AC-3 the test server answers a command that nothing confines", async () => {
    // Without a wait of this process, which holds the server.
    execFile("bash", ["-c", `echo x > /dev/tcp/127.0.0.1/${String(port)}`]);
    await expect.poll(() => connections).toBe(1);
  });
});
