/**
 * Checks one pull request against the merge rule, then merges it.
 *
 * Usage: node scripts/merge.ts <PR#> <full head sha> [--log <proof>] [--note "<text for the coordination line>"] [--do]
 *
 * DRY RUN BY DEFAULT: without --do it only reads, and prints READY or REFUSED. With --do and no refusal it runs
 * `gh pr merge --merge --match-head-commit <sha>` (never --admin), then appends one MERGED line to the coordination log.
 *
 * Every pull request, documentation included, needs a review of the head it merges (UN-37). `fx review gate` says which
 * one, with the kernel of the read clone and in that clone: its word is read, never its exit code. `pass`: the review of
 * the kernel holds. `refused`, or no clear answer: refused. `closed` only: the report verify-pr-<number>.md in a folder
 * of the proofs decides, and its first line is exactly "VERDICT GO <full head sha>". No report, one that cannot be read,
 * another first line, another or a short sha, or a second line that starts with VERDICT and says something else:
 * refused. Each report of that name, one for each folder, must pass; a report of another name is not read.
 *
 * It refuses when the pull request is not open, is a draft, does not target main or is not mergeable; its head is not the
 * given sha; a required check is missing, or any check on the head is not SUCCESS (cancelled, failed, skipped, running);
 * check-records.sh reports a problem; `fx status check` reports a problem on the result of the merge (main + this head,
 * in a throwaway shared clone, with the kernel of the read clone, which must hold clean code of main). For a code pull
 * request also: the head is behind main; `fx check sast` does not end with 0 problems on the result of the merge, whose
 * tree is the head's when the head is not behind (run here, with the rules of main and the Opengrep of PATH; the hosted
 * CI does not run it); a CodeQL alert is open on refs/pull/<n>/head (a green CodeQL check does not mean
 * zero alerts, and refs/pull/<n>/merge has no analysis); no proof that the macOS tests passed on that head.
 * Whether it is one comes from `fx check scope` with the table and the kernel of main, asked on the result of the merge
 * (docs/kernel/code-quality.md); without a clear answer it is one.
 * A command that gives no answer is a refusal, never a pass. What GitHub says of the pull request, its checks and its
 * alerts is read once the scan has ended.
 *
 * A change of the SAST rules or of the pin of Opengrep that changes what is found carries its change of
 * `.factory/security/sast-baseline.yaml`, so that the commit's own `check sast` (preflight, box, the exception
 * procedure) is green. `scripts/merge.ts` scans with the rules and the pin of `main` and refuses it
 * (`SAST_BASELINE_INVALID`, `SAST_BASELINE_STALE`, `SAST_BASELINE_COUNT` or `SAST_FINDING`). This is on purpose: no
 * pull request passes the gate by changing its judge. A person then decides: a security review, every other condition
 * of `scripts/merge.ts` met, that refusal the only one left, and the person's explicit yes before a merge outside the
 * script. A change of the rules that changes nothing that is found passes as usual. For a new pin that decision does
 * not apply: the pin is in a `package.json`, so the box refuses the commit (`install config changed`) before any
 * check, and that refusal stays. A new pin goes by the exception procedure of `docs/install/going-private.md`, where
 * the user merges. The baseline is the pull request's own, so an entry added there is seen by the review only.
 *
 * The gate's own code (this script, check-records.sh and what it imports) is held to the same rule as the kernel: it must
 * be committed code of main, as the read clone knows main, with no uncommitted change, and the same as main has now, the
 * SAST rules and the pin of Opengrep included. So a
 * pull request is never judged by its own version of the gate, nor by an old one. Run it as `node "$FACTORY_READ_CLONE/scripts/merge.ts"`, or from a clean checkout of main.
 *
 * Proof: --log, or a file of the proof folders. It is either the output of `pnpm test:macos` in a file named *macos*.log
 * whose last line is `rc=0 head=<sha>` and whose summary counts test files and tests that passed, or the saved output of scripts/preflight.sh in a file named *preflight*.log.
 * A preflight proves the macOS tests only when its test-macos step ran the whole list and gives the same two counts. One that ran part of it, relying
 * on a request check (scripts/request-reuse.ts) or not, is never a proof: the record it relies on is a file of the branch.
 *
 * Settings, read from the environment (no path is written here):
 *   FACTORY_READ_CLONE   a clone of the repository used for reading only, on main
 *   FACTORY_PROOF_DIRS   the folders of the proofs and of the review reports, separated by `:` (without it, no report is
 *                        found)
 *   FX_REVIEW_RECORDS    the folder of the records of `fx review`, which `fx review gate` reads (without it, it refuses)
 *   FACTORY_COORD_LOG    the coordination log (needed with --do)
 *
 * Exits 0 on READY or MERGED, 1 on REFUSED or a failed merge, 2 on wrong usage or a missing setting.
 */
import { execFile } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import type { ScopeKind } from "../packages/kernel/src/check/check-scope.ts";
import { checkPreflight, isFullMacosDetail, parseBlock, testCounts } from "./preflight-check.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = "tipyaf/factory";
const MIN_NODE = 26;
const TIMEOUT_MS = 90_000;
/** `fx check sast` ends itself after 5 minutes: this waits for its own answer. */
const SAST_TIMEOUT_MS = 6 * 60_000;
/** The folders and files the gate and the kernel that judges run from, the SAST rules and the pin of Opengrep included. */
const GATE_CODE = ["scripts", "packages/kernel/src", "packages/kernel/sast", "packages/kernel/package.json"] as const;

/** The checks every pull request needs. */
export const CI_CHECKS = ["Lint, typecheck, test", "Secret scan (gitleaks)"] as const;
/** The checks a code pull request needs besides. */
export const CODE_CHECKS = ["Analyze (actions)", "Analyze (javascript-typescript)", "CodeQL"] as const;

export interface CheckFact {
  readonly name?: string;
  readonly context?: string;
  readonly conclusion?: string;
  readonly state?: string;
  readonly status?: string;
}

export interface PullFacts {
  readonly headRefOid: string;
  readonly state: string;
  readonly isDraft: boolean;
  readonly baseRefName: string;
  readonly mergeable: string;
  readonly changedFiles: number;
  readonly statusCheckRollup: readonly CheckFact[] | null;
}

/** A review report found for the pull request; no text when it could not be read. */
export interface ReviewReport {
  readonly path: string;
  readonly text: string | undefined;
}

/** What `fx review gate` of main answers for the head. */
export interface ReviewGate {
  readonly answer: "closed" | "pass" | "refused";
  readonly why: string;
}

/** What the merge rule reads; an undefined fact refuses. A string in `status` or `alerts` is the reason of the refusal. */
export interface MergeFacts {
  readonly pull: string;
  readonly sha: string;
  readonly reviewGate: ReviewGate | undefined;
  /** Read only when the gate is closed. */
  readonly reviews: readonly ReviewReport[];
  readonly pr: PullFacts | undefined;
  /** What `fx check scope` of main says of the change; undefined, no clear answer, is code. */
  readonly kind: ScopeKind | undefined;
  readonly files: readonly string[] | undefined;
  readonly behind: number | undefined;
  readonly records: boolean;
  readonly status: true | string | undefined;
  /** Whether the gate's own code is main's; a string says why it is not. */
  readonly gate: true | string | undefined;
  readonly alerts: readonly string[] | string | undefined;
  /** What `fx check sast` says of the result of the merge; a string says why it is not green. */
  readonly sast: true | string | undefined;
  readonly proof: string | undefined;
  /** A preflight log of the head that ran the macOS tests in part only: it is named in the refusal. */
  readonly partial?: string | undefined;
}

function isCodeChange(kind: ScopeKind | undefined): boolean {
  return kind !== "document" && kind !== "tested-document";
}

/** True when `text` is a finished, green run of the macOS tests on `sha`. */
export function logProves(text: string, sha: string): boolean {
  const lines = stripVTControlCharacters(text).split("\n").map((line) => line.trim()).filter((line) => line !== "");
  return lines.at(-1) === `rc=0 head=${sha}` && testCounts(text) !== undefined;
}

/** How far the macOS tests ran in the passing preflight of `sha` made on a Mac that `text` holds; undefined: not at all. */
function macosRun(text: string, sha: string): "full" | "part" | undefined {
  if (checkPreflight(text, { head: sha }).length > 0) return undefined;
  const block = parseBlock(text);
  if (block?.platform !== "darwin") return undefined;
  const macos = block.steps.find((step) => step.name === "test-macos" && step.status === "pass");
  if (macos === undefined) return undefined;
  return block.relies === undefined && isFullMacosDetail(macos.detail) ? "full" : "part";
}

/** True when `text` holds a passing preflight of `sha` made on a Mac that ran the whole of the macOS tests. */
export function preflightProves(text: string, sha: string): boolean {
  return macosRun(text, sha) === "full";
}

/** Why this report does not allow the merge of `sha`, or undefined when it does. */
function reviewRefusal(text: string | undefined, sha: string): string | undefined {
  if (text === undefined) return "not readable";
  const lines = text.split("\n");
  const first = lines[0] ?? "";
  // A verdict line may be marked up ("**VERDICT ..."): it counts all the same.
  if (first.startsWith("VERDICT") && lines.some((line) => /^\W*VERDICT\b/.test(line) && line !== first)) return "two differing verdict lines";
  if (first === `VERDICT GO ${sha}`) return undefined;
  if (/^VERDICT:?\s+NO-GO\b/.test(first)) return "NO-GO";
  const other = /^VERDICT GO ([0-9a-f]{40})$/.exec(first)?.[1];
  return other === undefined ? 'first line is not "VERDICT GO <full head sha>"' : `it reviewed ${other}, not ${sha}`;
}

function reviewRefusals({ pull, sha, reviewGate, reviews }: MergeFacts): string[] {
  if (reviewGate?.answer === "pass") return [];
  if (reviewGate?.answer !== "closed") return [`fx review gate: ${reviewGate?.why ?? "no answer"}`];
  const name = `verify-pr-${pull}.md`;
  if (reviews.length === 0) return [`no review report ${name} in the folders of FACTORY_PROOF_DIRS (fx review gate is closed: ${reviewGate.why})`];
  return reviews.flatMap(({ path, text }) => {
    const why = reviewRefusal(text, sha);
    return why === undefined ? [] : [`review report ${path}: ${why} (a later review is read under the name ${name} only)`];
  });
}

function checkResult(check: CheckFact): string {
  return [check.conclusion, check.state, check.status].find((value) => value !== undefined && value !== "") ?? "UNKNOWN";
}

/** The reasons that the pull request itself gives, as GitHub shows it. */
function pullRefusals({ sha, files }: MergeFacts, pr: PullFacts, code: boolean): string[] {
  const reasons: string[] = [];
  if (pr.headRefOid !== sha) reasons.push(`head is ${pr.headRefOid}, not ${sha}`);
  if (pr.state !== "OPEN") reasons.push(`state ${pr.state}`);
  // Read from JSON: anything but a real `false` refuses.
  if ((pr.isDraft as unknown) !== false) reasons.push("draft");
  if (pr.baseRefName !== "main") reasons.push(`base ${pr.baseRefName}`);
  if (pr.mergeable !== "MERGEABLE") reasons.push(`mergeable=${pr.mergeable}`);
  if (files === undefined || files.length === 0 || !(files.length >= pr.changedFiles)) reasons.push("file list incomplete");
  const checks = (pr.statusCheckRollup ?? []).map((check) => ({ name: check.name ?? check.context, result: checkResult(check) }));
  for (const name of code ? [...CI_CHECKS, ...CODE_CHECKS] : CI_CHECKS) {
    if (!checks.some((check) => check.name === name)) reasons.push(`check missing: ${name}`);
  }
  for (const check of checks) if (check.result !== "SUCCESS") reasons.push(`check ${check.name ?? "without a name"}=${check.result}`);
  return reasons;
}

/** The reasons that hold for a change of code only. */
function codeRefusals({ behind, sast, alerts, proof, partial }: MergeFacts): string[] {
  const reasons: string[] = [];
  if (behind !== 0) reasons.push(`head is behind main by ${String(behind ?? "?")} (merge main, then run CI and the macOS tests again)`);
  if (sast !== true) reasons.push(`fx check sast on the head: ${sast ?? "no answer"}`);
  if (alerts === undefined || typeof alerts === "string") reasons.push(`CodeQL alerts: ${alerts ?? "no answer"}`);
  else if (alerts.length > 0) reasons.push(`open CodeQL alerts: ${alerts.join(", ")}`);
  if (proof === undefined) {
    const why = partial === undefined ? "" : `: ${partial} ran them in part only; a reduced preflight is never a proof (run pnpm test:macos)`;
    reasons.push(`no proof of the macOS tests for this head${why}`);
  }
  return reasons;
}

/** The reasons to refuse the merge; none when the pull request may be merged. */
export function refusals(facts: MergeFacts): string[] {
  if (facts.pr === undefined) return ["pull request not readable"];
  const code = isCodeChange(facts.kind);
  const reasons = [...pullRefusals(facts, facts.pr, code), ...reviewRefusals(facts)];
  if (facts.gate !== true) reasons.push(`the gate's own code ${facts.gate ?? "was not checked"}`);
  if (!facts.records) reasons.push("check-records.sh: problem or no answer");
  if (facts.status !== true) reasons.push(`fx status check on main + this head: ${facts.status ?? "no answer"}`);
  return code ? [...reasons, ...codeRefusals(facts)] : reasons;
}

interface Answer {
  readonly ok: boolean;
  readonly out: string;
  readonly err: string;
}

function run(command: string, args: readonly string[], cwd?: string, timeout = TIMEOUT_MS): Promise<Answer> {
  return new Promise((resolve) => {
    execFile(command, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout, ...(cwd === undefined ? {} : { cwd }) }, (error, out, err) => {
      resolve({ ok: error === null, out, err: (err === "" ? (error?.message ?? "") : err).trim() });
    });
  });
}

function short(text: string, length = 200): string {
  return text.slice(0, length);
}

/** Why `folder` does not hold the gate's code as main has it now, by what `clone` knows of main; undefined when it does. */
async function notMain(clone: string, folder: string): Promise<string | undefined> {
  const [tip, dirty] = await Promise.all([run("git", ["-C", folder, "rev-parse", "HEAD"]), run("git", ["-C", folder, "status", "--porcelain"])]);
  if (!tip.ok) return "is not in a git checkout";
  const onMain = await run("git", ["-C", clone, "merge-base", "--is-ancestor", tip.out.trim(), "origin/main"]);
  if (!onMain.ok) return "is not on a commit of main";
  if (!dirty.ok || dirty.out !== "") return "has uncommitted changes";
  const same = await run("git", ["-C", clone, "diff", "--quiet", "--no-ext-diff", tip.out.trim(), "origin/main", "--", ...GATE_CODE]);
  return same.ok ? undefined : "is not the code main has now: update that checkout";
}

/** What `fx check scope` answered, or undefined when it is not one of its kinds. */
function parseKind(answer: Answer): ScopeKind | undefined {
  if (!answer.ok) return undefined;
  try {
    const kind = (JSON.parse(answer.out) as { kind?: unknown } | null)?.kind;
    return kind === "document" || kind === "tested-document" || kind === "code" ? kind : undefined;
  } catch {
    return undefined;
  }
}

/** The one line of `fx review gate`, whatever its exit code; undefined when it printed anything else. */
export function parseGate(out: string): ReviewGate | undefined {
  const [, answer, why = ""] = /^REVIEW GATE (closed|pass|refused) ([^\n]+)\n$/.exec(out) ?? [];
  return answer === "closed" || answer === "pass" || answer === "refused" ? { answer, why } : undefined;
}

/** True when `fx check sast` scanned at least one file and found nothing; else what it said. */
export function readSast({ ok, out, err }: Pick<Answer, "ok" | "out" | "err">): true | string {
  if (ok && /^0 problems in [1-9]\d* files, \d+ accepted$/m.test(out)) return true;
  // What the check printed; only without it, what the process said (`err` holds "Command failed: ..." besides).
  const text = out.trim() === "" ? err.trim() : out.trim();
  return text === "" ? "no answer" : short(text, 600);
}

interface Judged {
  readonly status: true | string;
  readonly sast?: true | string | undefined;
  readonly reviewGate?: ReviewGate | undefined;
  readonly kind?: ScopeKind | undefined;
}

/**
 * The answer of the review gate, then on main + this head: the exit check (true, or the reason), the kind of the change
 * and, for code, the SAST scan. Never runs code of the pull request.
 */
async function judgeMerge(clone: string, pull: string, sha: string): Promise<Judged> {
  const git = (folder: string, ...args: string[]): Promise<Answer> => run("git", ["-C", folder, ...args]);
  // review-set holds the cases of the measure that opens the review gate; the gate itself fetches nothing.
  const fetched = await git(clone, "fetch", "-q", "origin", "main", `pull/${pull}/head`, "review-set");
  if (!fetched.ok) return { status: `fetch failed: ${short(fetched.err)}` };
  // The kernel that judges is the one of the read clone: it must be the committed code of main.
  const kernel = await notMain(clone, clone);
  if (kernel !== undefined) return { status: `the read clone ${kernel}` };
  const main = join(clone, "packages/kernel/src/cli/main.ts");
  // In the read clone: in the folder of the merge check below, origin/main holds the head already.
  const reviewGate = parseGate((await run(process.execPath, [main, "review", "gate", "--pr", pull, "--head", sha], clone)).out);
  const temporary = mkdtempSync(join(tmpdir(), "merge-status-"));
  const folder = join(temporary, "w");
  try {
    // A shared clone, not a worktree: the check also reads refs/remotes/origin/main, which must be the result of the merge
    // here (a specs pull request adds the request folder that its plan line names), and the refs of the read clone stay.
    const tip = await git(clone, "rev-parse", "origin/main");
    if (!tip.ok) return { status: `no origin/main: ${short(tip.err)}`, reviewGate };
    const steps: readonly (readonly [string, () => Promise<Answer>])[] = [
      ["clone", () => run("git", ["clone", "-q", "--shared", "--no-checkout", clone, folder])],
      ["checkout", () => git(folder, "checkout", "-q", "--detach", tip.out.trim())],
      ["merge with main", () => git(folder, "-c", "user.name=merge-check", "-c", "user.email=merge-check@localhost", "-c", "core.hooksPath=/dev/null", "merge", "-q", "--no-ff", "-m", "merge check", sha)],
      ["update-ref", () => git(folder, "update-ref", "refs/remotes/origin/main", "HEAD")],
    ];
    for (const [name, step] of steps) {
      const done = await step();
      if (!done.ok) return { status: `${name} failed: ${short(done.err)}`, reviewGate };
    }
    const fx = (...args: string[]): Promise<Answer> => run(process.execPath, [main, ...args], folder);
    // From the tip of main to the merge: the table is the one main has now, also for a head that is behind it.
    const scope = fx("check", "scope", "--base", tip.out.trim(), "--json").then(parseKind);
    const scan = scope.then(async (kind) => (isCodeChange(kind) ? readSast(await run(process.execPath, [main, "check", "sast"], folder, SAST_TIMEOUT_MS)) : undefined));
    const [check, kind, sast] = await Promise.all([fx("status", "check"), scope, scan]);
    if (check.ok && check.out.includes("exit check: 0 problems")) return { status: true, kind, sast, reviewGate };
    const text = `${check.out}${check.err}`.trim();
    return { status: text === "" ? "no answer" : short(text, 600), kind, sast, reviewGate };
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

/** The open CodeQL alerts as "#n path", or why they are not known. The analyses of this very head must exist first. */
async function openAlerts(pull: string, sha: string): Promise<readonly string[] | string> {
  const ref = `refs/pull/${pull}/head`;
  const api = (path: string, query: string): Promise<Answer> => run("gh", ["api", "--paginate", `repos/${REPO}/code-scanning/${path}`, "-q", query]);
  const [done, open] = await Promise.all([
    api(`analyses?ref=${ref}&per_page=100`, `.[] | select(.commit_sha == "${sha}") | .category`),
    api(`alerts?ref=${ref}&state=open&per_page=100`, '.[] | "#\\(.number) \\(.most_recent_instance.location.path)"'),
  ]);
  if (!done.ok || !open.ok) return `no answer: ${short(done.ok ? open.err : done.err)}`;
  for (const category of ["/language:actions", "/language:javascript-typescript"]) {
    if (!done.out.split("\n").includes(category)) {
      // CodeQL's default setup starts on a push only, not when a pull request is opened or reopened.
      return `no analysis ${category} for this head yet: wait for a CodeQL run that is still going; if none started, push an empty commit, and the new head then needs its review and its macOS proof again`;
    }
  }
  return open.out.split("\n").filter((line) => line !== "");
}

/** The first file that proves the macOS tests on `sha` (the given one, or one of the proof folders), else one that ran part of them. */
function findProof(sha: string, given: string | undefined, folders: readonly string[]): Pick<MergeFacts, "proof" | "partial"> {
  const paths =
    given === undefined
      ? folders.filter((folder) => existsSync(folder)).flatMap((folder) => readdirSync(folder).filter((name) => /(macos|preflight).*\.log$/.test(name)).map((name) => join(folder, name)))
      : [given];
  let partial: string | undefined;
  for (const path of paths) {
    let text: string;
    try {
      text = readFileSync(path, "utf8");
    } catch {
      continue;
    }
    if (logProves(text, sha) || preflightProves(text, sha)) return { proof: path };
    if (macosRun(text, sha) === "part") partial ??= basename(path);
  }
  return { proof: undefined, partial };
}

/** The review reports of the pull request: verify-pr-<number>.md of each proof folder that has one. */
export function findReviews(pull: string, folders: readonly string[]): ReviewReport[] {
  return folders.flatMap((folder): ReviewReport[] => {
    const path = join(folder, `verify-pr-${pull}.md`);
    try {
      return [{ path, text: readFileSync(path, "utf8") }];
    } catch (error) {
      // Only "there is no such file" is an absence; any other failure is a report that cannot be read.
      const code = (error as NodeJS.ErrnoException).code;
      return code === "ENOENT" || code === "ENOTDIR" ? [] : [{ path, text: undefined }];
    }
  });
}

interface Options {
  readonly pull: string;
  readonly sha: string;
  readonly merge: boolean;
  readonly log: string | undefined;
  readonly note: string | undefined;
}

/** The arguments of the command, or undefined on wrong usage. */
export function parseArgs(args: readonly string[]): Options | undefined {
  const values = new Map<string, string>();
  const positions: string[] = [];
  let merge = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    if (arg === "--do") merge = true;
    else if (arg === "--log" || arg === "--note") {
      const value = args[index + 1];
      if (value === undefined || value === "" || value.startsWith("--")) return undefined;
      values.set(arg, value);
      index += 1;
    } else positions.push(arg);
  }
  const [pull, sha] = positions;
  if (positions.length !== 2 || pull === undefined || sha === undefined || !/^\d+$/.test(pull) || !/^[0-9a-f]{40}$/.test(sha)) return undefined;
  return { pull, sha, merge, log: values.get("--log"), note: values.get("--note") };
}

function wrong(message: string): number {
  process.stderr.write(`${message}\n`);
  return 2;
}

function say(message: string): void {
  process.stdout.write(`${message}\n`);
}

function parsePull(answer: Answer): PullFacts | undefined {
  if (!answer.ok) return undefined;
  try {
    return JSON.parse(answer.out) as PullFacts;
  } catch {
    return undefined;
  }
}

/** Everything the merge rule reads. */
async function readFacts({ pull, sha, log }: Options, clone: string, folders: readonly string[]): Promise<MergeFacts> {
  const recordsCheck = await run("bash", [join(HERE, "check-records.sh"), pull]);
  const { status, kind, sast, reviewGate } = await judgeMerge(clone, pull, sha); // after check-records.sh: both fetch in the same clone
  // GitHub is asked after the scan, which is long: a check may have turned red, or main moved, meanwhile.
  const [view, list, alerts, compare] = await Promise.all([
    run("gh", ["pr", "view", pull, "--repo", REPO, "--json", "headRefOid,state,isDraft,baseRefName,mergeable,changedFiles,statusCheckRollup"]),
    run("gh", ["api", "--paginate", `repos/${REPO}/pulls/${pull}/files?per_page=100`, "-q", ".[] | .filename, (.previous_filename // empty)"]),
    openAlerts(pull, sha),
    run("gh", ["api", `repos/${REPO}/compare/main...${sha}`, "-q", ".behind_by"]),
  ]);
  const pr = parsePull(view);
  const files = list.ok ? list.out.split("\n").filter((line) => line !== "") : undefined;
  const behind = compare.ok && /^\d+$/.test(compare.out.trim()) ? Number(compare.out.trim()) : undefined;
  const gate = (await notMain(clone, HERE)) ?? true; // after the fetch of judgeMerge: main is the one just fetched
  const { proof, partial } = findProof(sha, log, folders);
  const reviews = findReviews(pull, folders);
  const records = recordsCheck.ok && recordsCheck.out.includes(`head: ${sha} `); // the clone is shared: it must name this head
  return { pull, reviewGate, reviews, pr, sha, kind, files, behind, records, status, gate, alerts, sast, proof, partial };
}

async function main(args: readonly string[]): Promise<number> {
  const options = parseArgs(args);
  if (options === undefined) return wrong('usage: node scripts/merge.ts <PR#> <full head sha> [--log <file>] [--note "<text>"] [--do]');
  if (Number(process.versions.node.split(".")[0]) < MIN_NODE) return wrong(`merge: needs the Node of .nvmrc (${String(MIN_NODE)} or later)`);
  const clone = process.env["FACTORY_READ_CLONE"] ?? "";
  const coord = process.env["FACTORY_COORD_LOG"] ?? "";
  if (clone === "") return wrong("merge: FACTORY_READ_CLONE is not set");
  if (options.merge && !existsSync(coord)) return wrong("merge: --do needs FACTORY_COORD_LOG, the path of the coordination log");
  const { pull, sha } = options;
  const folders = (process.env["FACTORY_PROOF_DIRS"] ?? "").split(":").filter((folder) => folder !== "");

  const facts = await readFacts(options, clone, folders);
  const { pr, proof } = facts;
  const reasons = refusals(facts);

  const kind = isCodeChange(facts.kind) ? "code" : "docs/specs";
  const count = String(pr?.statusCheckRollup?.length ?? "?");
  const id = `#${pull} ${sha.slice(0, 8)} (${kind}, ${count} checks${proof === undefined ? "" : `, proof ${basename(proof)}`})`;
  if (reasons.length > 0) {
    say(`REFUSED ${id}\n- ${reasons.join("\n- ")}`);
    return 1;
  }
  if (!options.merge) {
    say(`READY ${id}: dry run, nothing merged. Add --do to merge.`);
    return 0;
  }
  const merged = await run("gh", ["pr", "merge", pull, "--repo", REPO, "--merge", "--match-head-commit", sha]);
  const after = await run("gh", ["pr", "view", pull, "--repo", REPO, "--json", "state,mergeCommit", "-q", '.state + " " + (.mergeCommit.oid // "")']);
  const [state = "", commit = ""] = after.out.trim().split(" ");
  if (state !== "MERGED") {
    say(`FAILED ${id}: state ${state === "" ? "unknown" : state}. ${short(merged.err, 300)}`);
    return 1;
  }
  const time = `${new Date().toISOString().slice(0, 19)}Z`;
  const note = options.note === undefined ? "" : ` ${options.note.replace(/\s+/g, " ")}`;
  appendFileSync(coord, `${time} [orchestrator] MERGED #${pull} ${commit.slice(0, 8)} (head ${sha.slice(0, 8)}, ${kind}, checks ${count}/${count}${proof === undefined ? "" : ", macOS tests PASS"}).${note}\n`);
  say(`MERGED ${id} -> ${commit}; coordination line written.`);
  return 0;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
