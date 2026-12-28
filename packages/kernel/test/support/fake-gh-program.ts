/**
 * The program behind `fakeGh`: `<state folder> <gh arguments>`. It answers `gh pr create` and `gh pr list` as GitHub does:
 * a pull request of the repository that is open follows its branch on `origin`. Any other call ends with code 1.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { GhPlan, Pull } from "./fake-gh.ts";

const dir = process.argv[2] ?? "";
const args = process.argv.slice(3);
const planFile = join(dir, "plan.json");
const plan = JSON.parse(readFileSync(planFile, "utf8")) as GhPlan;

function option(name: string): string | undefined {
  const at = args.indexOf(name);
  return at < 0 ? undefined : args[at + 1];
}

/** The commit of `branch` on `origin`, empty when it is not there. */
function onOrigin(branch: string): string {
  return spawnSync("git", ["--git-dir", plan.bare, "rev-parse", "--verify", "-q", `refs/heads/${branch}`], { encoding: "utf8" }).stdout.trim();
}

function save(pulls: readonly Pull[]): void {
  writeFileSync(planFile, JSON.stringify({ ...plan, pulls }));
}

/** The pull request as GitHub knows it now: one that is `late` still answers its old head that many times. */
function refreshed(pull: Pull): Pull {
  if (pull.state !== "OPEN" || pull.isCrossRepository) return pull;
  const head = onOrigin(pull.headRefName);
  if (head === "" || head === pull.headRefOid) return pull;
  return pull.late > 0 ? { ...pull, late: pull.late - 1 } : { ...pull, headRefOid: head };
}

function create(): number {
  const body = option("--body-file");
  if (body !== undefined) copyFileSync(body, join(dir, "body.md"));
  const url = plan.output.split("\n").find((line) => line.startsWith("https://"));
  if (plan.exit === 0 && url !== undefined) {
    const branch = option("--head") ?? "";
    const made: Pull = { number: 100 + plan.pulls.length, url, state: "OPEN", headRefName: branch, baseRefName: option("--base") ?? "", headRefOid: onOrigin(branch), isCrossRepository: false, late: 0 };
    save([...plan.pulls, made]);
  }
  process.stdout.write(`${plan.output}\n`);
  return plan.exit;
}

function list(): number {
  const fields = option("--json");
  if (fields === undefined) return 1;
  const pulls = plan.pulls.map(refreshed);
  save(pulls);
  const [state, head, base] = [option("--state") ?? "open", option("--head"), option("--base")];
  const found = pulls.filter((pull) => (state === "all" || pull.state.toLowerCase() === state) && (head === undefined || pull.headRefName === head) && (base === undefined || pull.baseRefName === base));
  const wanted = fields.split(",");
  process.stdout.write(`${JSON.stringify(found.map((pull) => Object.fromEntries(Object.entries(pull).filter(([name]) => wanted.includes(name)))))}\n`);
  return 0;
}

appendFileSync(join(dir, "gh-calls.jsonl"), `${JSON.stringify(args)}\n`);
const call = args.slice(0, 2).join(" ");
process.exitCode = call === "pr create" ? create() : call === "pr list" ? list() : 1;
