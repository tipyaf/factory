import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { Claim, Envelope, Finding, OpenFinding, Place, Proof, Review, ReviewRecord, TestProof } from "./review-shape.ts";

export type ReadVersion = (version: "head" | "base", file: string) => readonly string[] | undefined;

export interface ExamineInput {
  readonly envelope: Envelope;
  readonly review: Review;
  readonly previous: readonly ReviewRecord[];
  readonly answers: unknown;
  readonly read: ReadVersion;
}

const QUOTE_LEAST = 8;
const LOCATED_FAULTS = 10;
const LOCATED_LINES = 5;
const NEVER_LOW: ReadonlySet<string> = new Set(["guard-bypass", "fail-open", "private-data", "wider-access", "supply-chain"]);
const NOT_A_RESULT: ReadonlySet<number> = new Set([124, 126, 127]);
// The second lookbehind is for a path glued to an option, as `-C/Users`.
const SESSION_PATH = /(?:(?<![\w.~-])|(?<=(?<![\w./-])-[A-Za-z]+))\/(?:tmp|private|home|Users)(?![\w.-])|\.\.\/+(?:input|repo|installed)(?![\w-])/;

type Report = (code: string, message: string) => void;
type QuoteFault = (place: Place) => string | undefined;

/** A later round reads other files and earlier findings, which nothing computes yet. */
export function laterRound(round: number, previous: readonly unknown[], answers: unknown): Problem | undefined {
  if (round <= 1 && previous.length === 0 && answers === null) return undefined;
  return problem("REVIEW_ROUND", "a round after the first cannot be reviewed yet", 1);
}

/** Why a place is not what it says, else `undefined`. */
function quoteCheck(envelope: Envelope, read: ReadVersion): QuoteFault {
  const changed = new Set(envelope.changed_files.map((file) => file.path));
  let located = 0;
  return ({ file, line = 0, quote = "", whole, version = "head" }) => {
    const lines = read(version, file);
    if (whole === true) {
      if (!changed.has(file)) return `\`whole\` names ${file}, which is not a changed file`;
      return lines === undefined || lines.length === 0 ? undefined : `\`whole\` is for a file without a line, and ${file} has lines at the ${version}`;
    }
    if (lines === undefined) return `${file} is not in the ${version}`;
    const [wanted, held] = [quote.trim(), lines[line - 1]];
    const enough = (text: string): boolean => wanted !== "" && text.includes(wanted) && (wanted.length >= QUOTE_LEAST || wanted === text.trim());
    if (held !== undefined && enough(held)) return undefined;
    const message = `line ${String(line)} of ${file} does not hold the quote`;
    if (located >= LOCATED_FAULTS) return message;
    located += 1;
    const found = lines.flatMap((text, index) => (enough(text) ? [index + 1] : [])).slice(0, LOCATED_LINES);
    return found.length === 0 ? message : `${message}; it is on line ${found.join(", ")}`;
  };
}

function fileProblems({ envelope, review }: ExamineInput, open: ReadonlyMap<string, OpenFinding>, report: Report): void {
  const named = new Set([...open.values()].flatMap(({ finding }) => finding.where.map((place) => place.file)));
  for (const path of envelope.files_to_cover) {
    const count = review.files.filter((file) => file.path === path).length;
    if (count !== 1) report("REVIEW_FILES", count === 0 ? `${path} is not in \`files\`` : `${path} is in \`files\` ${String(count)} times`);
  }
  for (const file of review.files) {
    const fail = (why: string): void => { report("REVIEW_FILES", `${file.path}: ${why}`); };
    if (!envelope.files_to_cover.includes(file.path)) fail("is not a file to cover");
    if (file.read === "not_reviewed") {
      if ((file.why ?? "").trim() === "") fail("`not_reviewed` needs `why`");
      continue;
    }
    if (file.result === undefined) fail("`reviewed` needs `result`");
    if (file.result === "reported" && !named.has(file.path)) fail("`reported`, and no open finding names it");
    if (file.result === "no_defect" && named.has(file.path)) fail("`no_defect`, and an open finding names it");
    if (file.result === "seen_not_reported" && (file.seen ?? "").trim() === "") fail("`seen_not_reported` needs `seen`");
  }
}

function caughtFault({ envelope, read }: ExamineInput, proof: TestProof, open: ReadonlyMap<string, OpenFinding>): string | undefined {
  const caught = proof.caught_by;
  if ("test" in caught) return read("head", caught.test) === undefined ? `${caught.test} is not a file of the head` : undefined;
  if ("finding" in caught) return open.has(caught.finding) ? undefined : `${caught.finding} is not an open finding`;
  if (envelope.review_kind === "code") return "only a test or a finding catches a wrong build of code";
  return caught.criterion === proof.target ? undefined : "a criterion catches its own target only";
}

function targetProblems(input: ExamineInput, open: ReadonlyMap<string, OpenFinding>, incomplete: boolean, report: Report): void {
  const { envelope, review } = input;
  for (const target of envelope.targets) {
    const count = review.test_proofs.filter((proof) => proof.target === target).length;
    if (count > 1 || (count === 0 && !incomplete)) report("REVIEW_TARGET", `the target ${target} is there ${String(count)} times`);
  }
  for (const proof of review.test_proofs) {
    if (!envelope.targets.includes(proof.target)) report("REVIEW_TARGET", `${proof.target} is not a target of the review`);
    const why = caughtFault(input, proof, open);
    if (why !== undefined) report("REVIEW_TARGET", `${proof.target}: ${why}`);
  }
}

function proofFaults(proof: Proof): string[] {
  if ("read" in proof) return [];
  const faults: string[] = [];
  const commands = [proof.command, proof.harmless !== undefined && "after" in proof.harmless ? proof.harmless.after : ""];
  if (commands.some((command) => SESSION_PATH.test(command))) faults.push("the command names a path of the session");
  if (proof.exit === 0) faults.push("a proof exits with another code than 0 while the defect is there");
  if (NOT_A_RESULT.has(proof.exit) || proof.exit > 128) faults.push(`exit ${String(proof.exit)} says that the command did not run to its end`);
  if (proof.harmless === undefined) faults.push("the proof has no `harmless`");
  return faults;
}

function findingProblems(finding: Finding, quote: QuoteFault, report: Report): void {
  const { id, severity } = finding;
  for (const place of finding.where) {
    const why = quote(place);
    if (why !== undefined) report("REVIEW_QUOTE", `${id}: ${why}`);
  }
  for (const why of proofFaults(finding.proof)) report("REVIEW_PROOF", `${id}: ${why}`);
  if (severity === "low" && NEVER_LOW.has(finding.class)) report("REVIEW_SEVERITY", `${id}: the class ${finding.class} is never low`);
  if (severity !== "low" && finding.class === "unproven-behaviour" && finding.criterion === undefined && finding.rule === undefined) {
    report("REVIEW_SEVERITY", `${id}: a missing test is above low only with \`criterion\` or \`rule\``);
  }
}

function claimFault(claim: Claim, open: ReadonlyMap<string, OpenFinding>, quote: QuoteFault): string | undefined {
  if (claim.result === "refuted") return claim.finding !== undefined && open.has(claim.finding) ? undefined : "`refuted` needs an open finding";
  if (claim.result !== "holds") return undefined;
  const { evidence } = claim;
  if (evidence === undefined) return "`holds` needs evidence";
  if ("command" in evidence) return evidence.exit === 0 ? undefined : "the command of the evidence does not exit 0";
  return quote(evidence);
}

function roundProblems({ envelope, review }: ExamineInput, report: Report): void {
  if (envelope.round > 1) return;
  const later = [
    ...(review.rechecks === undefined ? [] : ["rechecks"]),
    ...(review.missed_low === undefined ? [] : ["missed_low"]),
    ...(review.findings.some((finding) => finding.origin !== undefined) ? ["origin"] : []),
    ...(review.files.some((file) => file.earlier_note !== undefined) ? ["earlier_note"] : []),
  ];
  for (const key of later) report("REVIEW_ROUND", `\`${key}\` is not for round 1`);
}

/** What a script can say about the file of the reviewer: one problem makes it unusable. */
export function examine(input: ExamineInput): { readonly problems: readonly Problem[]; readonly open: ReadonlyMap<string, OpenFinding> } {
  const { envelope, review } = input;
  const problems: Problem[] = [];
  const report: Report = (code, message) => { problems.push(problem(code, message, 1)); };
  const later = laterRound(envelope.round, input.previous, input.answers);
  if (later !== undefined) problems.push(later);

  const open = new Map<string, OpenFinding>(review.findings.map((finding) => [finding.id, { finding, since: envelope.round, result: "new" }]));
  review.findings.forEach((finding, index) => {
    const expected = `R${String(envelope.round)}-${String(index + 1)}`;
    if (finding.id !== expected) report("REVIEW_ID", `the finding ${finding.id} must be ${expected}`);
  });

  const incomplete = review.files.some((file) => file.read === "not_reviewed" && envelope.files_to_cover.includes(file.path));
  const quote = quoteCheck(envelope, input.read);
  fileProblems(input, open, report);
  if (review.guarantees.length === 0 && !incomplete) report("REVIEW_GUARANTEE", "the review has no guarantee");
  for (const item of review.guarantees) if (item.tried.length === 0) report("REVIEW_GUARANTEE", `no input was tried for: ${item.guarantee}`);
  targetProblems(input, open, incomplete, report);
  for (const finding of review.findings) findingProblems(finding, quote, report);
  review.claims.forEach((claim, index) => {
    const why = claimFault(claim, open, quote);
    if (why !== undefined) report("REVIEW_CLAIM", `claims[${String(index)}]: ${why}`);
  });
  roundProblems(input, report);
  return { problems, open };
}
