/** What `fx clean checkout` decides (REQ-080/S-2): what keeps a checkout, what is refused, what is printed. Pure. */

import { parseDocument } from "yaml";
import { expiredRawFiles, RAW_DIR, type PathKind } from "../measure/record.ts";
import { isExempt, parseTargetArgs, statusEntries } from "./clean.ts";
import { COPY_REFS } from "./steps.ts";

export const MARK = ".fx-raw-copy";
export const CHECKOUT_USAGE = "usage: fx clean checkout <folder> [--raw-to <folder>] [--apply]\n";

export interface CheckoutArgs {
  readonly folder: string;
  readonly rawTo: string | undefined;
  readonly apply: boolean;
}

/** The arguments after `checkout`; undefined on wrong usage. */
export function parseCheckoutArgs(args: readonly string[]): CheckoutArgs | undefined {
  const parsed = parseTargetArgs(args, "--raw-to");
  return parsed === undefined ? undefined : { folder: parsed.target, rawTo: parsed.value, apply: parsed.apply };
}

export interface CheckoutFacts {
  readonly stage: "first" | "before-removal";
  readonly modified: readonly string[];
  readonly hiddenEdits: readonly string[];
  readonly ignored: readonly string[];
  readonly nested: readonly string[];
  readonly stashes: readonly string[];
  readonly linkedWorktrees: readonly string[];
  readonly unheld: readonly string[];
  readonly remoteUnusable: string | null;
  readonly leftovers: readonly string[];
  readonly alive: readonly string[];
  readonly strangeRaw: readonly string[];
  readonly raw: readonly {
    readonly name: string;
    readonly expired: boolean;
    readonly copy: "none" | "same" | "other";
  }[];
  readonly rawTo: boolean;
  readonly failed: readonly string[];
}

const NAMED = 10;

function named(what: string, items: readonly string[]): string[] {
  if (items.length === 0) return [];
  const more = items.length > NAMED ? ` and ${String(items.length - NAMED)} more` : "";
  return [`${what} ${items.slice(0, NAMED).join(", ")}${more}`];
}

function rawReason(facts: CheckoutFacts, raw: CheckoutFacts["raw"][number]): string[] {
  if (raw.expired) return [];
  if (!facts.rawTo) return [`the raw output ${raw.name} is not 30 days old and no --raw-to is given`];
  if (raw.copy === "other") return [`the destination holds other bytes under the name of the raw output ${raw.name}`];
  if (raw.copy === "none" && facts.stage === "before-removal") return [`the raw output ${raw.name} has no identical copy at the destination`];
  return [];
}

/** Deletes the objects that nothing names: `git prune` leaves the packed ones. The two settings keep what a reflog names. */
const FORGET = "git -c gc.reflogExpire=never -c gc.reflogExpireUnreachable=never gc --prune=now";

const isCopy = (name: string): boolean => name.startsWith(COPY_REFS);

export function keptReasons(facts: CheckoutFacts): string[] {
  return [
    ...named("modified or untracked, compared with every filter off:", facts.modified),
    ...named("marked skip-worktree or assume-unchanged:", facts.hiddenEdits),
    ...named("ignored:", facts.ignored),
    ...named("a submodule or a nested git entry:", facts.nested),
    ...named("stash:", facts.stashes),
    ...named("linked worktree:", facts.linkedWorktrees),
    ...named(`copies of discarded files (in that checkout, while nothing runs there, see one with: git show --stat <ref>, delete it with: git update-ref -d <ref>, then ${FORGET}):`, facts.unheld.filter(isCopy)),
    ...named("the remote origin does not hold:", facts.unheld.filter((name) => !isCopy(name))),
    ...(facts.remoteUnusable === null ? [] : [facts.remoteUnusable]),
    ...named("records that are not saved:", facts.leftovers),
    ...named("alive or cannot be told:", facts.alive),
    ...named("not the output of a run in the raw folder:", facts.strangeRaw),
    ...facts.raw.flatMap((raw) => rawReason(facts, raw)),
    ...named("checks that could not be made:", facts.failed),
  ];
}

const RAW_NAME = /^run-\d{8}T\d{9}Z-\d{4}\.jsonl$/;

export const isRawName = (name: string): boolean => RAW_NAME.test(name);

/** The names of run outputs older than 30 days at `at`. */
export function oldOutputs(names: readonly string[], at: string): string[] {
  return expiredRawFiles(names.filter(isRawName), at);
}

/** The entries of `git status --porcelain=v1 -z -uall --ignored=matching`: what changed, and what is ignored and not exempt. */
export function statusFacts(status: string): { readonly modified: string[]; readonly ignored: string[] } {
  const entries = statusEntries(status);
  return {
    modified: entries.filter((entry) => entry.code !== "!!").map((entry) => entry.path),
    ignored: entries.filter((entry) => entry.code === "!!" && !entry.path.startsWith(RAW_DIR) && !isExempt(entry.path)).map((entry) => entry.path),
  };
}

export interface RemoteRefs {
  /** The commits that the branches and tags point to, annotated tags peeled. */
  readonly tips: string[];
  /** The objects of the tags themselves. */
  readonly tags: string[];
  /** Every object a branch or a tag answers. */
  readonly objects: string[];
}

export function remoteRefs(listing: string): RemoteRefs {
  const refs = new Map<string, string>();
  for (const line of listing.split("\n")) {
    const [object = "", ref = ""] = line.split("\t");
    if (ref.startsWith("refs/heads/") || ref.startsWith("refs/tags/")) refs.set(ref, object);
  }
  const tips = [...refs].flatMap(([ref, object]) => (ref.endsWith("^{}") || !refs.has(`${ref}^{}`) ? [object] : []));
  const tags = [...refs].flatMap(([ref, object]) => (ref.startsWith("refs/tags/") && !ref.endsWith("^{}") ? [object] : []));
  return { tips: [...new Set(tips)], tags, objects: [...refs.values()] };
}

export interface LocalRef {
  readonly object: string;
  readonly type: string;
  readonly name: string;
}

/** The lines of `git for-each-ref --format=%(objectname) %(objecttype) %(refname)`. */
export function localRefs(listing: string): LocalRef[] {
  return listing.split("\n").flatMap((line) => {
    const [object = "", type = "", name = ""] = line.split(" ");
    return name === "" ? [] : [{ object, type, name }];
  });
}

/** The commits that `git fsck --unreachable` lists. */
export function unreachableCommits(output: string): string[] {
  return output.split("\n").flatMap((line) => /^unreachable commit ([0-9a-f]+)$/.exec(line)?.[1] ?? []);
}

/** The refs, then the commits, that the remote does not hold; `held` is every commit its tips lead to. */
export function unheldWork(refs: readonly LocalRef[], commits: readonly string[], held: ReadonlySet<string>, remote: RemoteRefs): string[] {
  const unheld = new Set(commits.filter((commit) => commit !== "" && !held.has(commit)));
  const tags = new Set(remote.tags);
  const objects = new Set(remote.objects);
  const lost = refs.filter((ref) => {
    if (ref.type === "tag") return !tags.has(ref.object);
    return ref.type === "commit" ? unheld.has(ref.object) : !objects.has(ref.object);
  });
  return [...lost.map((ref) => ref.name), ...[...unheld].map((commit) => commit.slice(0, 12))];
}

/** The path of an `origin` that is a folder of this machine, as git reads it; undefined for any other address. */
export function localRemotePath(url: string, home: string | undefined): string | undefined {
  if (url.startsWith("file://")) {
    const rest = url.slice("file://".length);
    const path = rest.slice(Math.max(0, rest.indexOf("/")));
    // the escapes are the bytes of a UTF-8 path, so a run of them is decoded as a whole
    return path.replace(/(?:%[0-9a-fA-F]{2})+/g, (run) => Buffer.from(run.replaceAll("%", ""), "hex").toString("utf8"));
  }
  // `scheme://` and the `host:path` of ssh have a colon before any slash
  if (/^[^/]*:/.test(url)) return undefined;
  return home !== undefined && home !== "" && (url === "~" || url.startsWith("~/")) ? `${home}${url.slice(1)}` : url;
}

/** The object folders that the text of `objects/info/alternates` names; undefined when a line is quoted and not read. */
export function alternateEntries(text: string): string[] | undefined {
  const lines = text.split("\n").filter((line) => line !== "" && !line.startsWith("#"));
  return lines.some((line) => line.startsWith('"')) ? undefined : lines;
}

/** `project.id` from the text of `.factory/project.yaml`. */
export function projectId(text: string): string | undefined {
  const document = parseDocument(text);
  if (document.errors.length > 0) return undefined;
  const id = document.getIn(["project", "id"]);
  return typeof id === "string" && id !== "" ? id : undefined;
}

export interface TargetFacts {
  readonly folderIsLink: boolean;
  readonly touchesCurrent: boolean;
  readonly mainCheckout: boolean;
  readonly sameProject: boolean;
  readonly destination:
    | {
        readonly rootKind: PathKind;
        readonly folderKind: PathKind;
        readonly insideTarget: boolean;
        readonly marked: boolean;
        readonly mode: number;
      }
    | undefined;
}

/** Why the folder or the destination is not judged at all; undefined when it is. */
export function refusal({ folderIsLink, touchesCurrent, mainCheckout, sameProject, destination }: TargetFacts): string | undefined {
  if (folderIsLink) return "the folder is a link";
  if (touchesCurrent) return "the folder is, holds or lies inside the current checkout";
  if (!mainCheckout) return "the folder is not the main checkout of a git repository";
  if (!sameProject) return "its .factory/project.yaml does not give the project.id of the current checkout";
  if (destination === undefined) return undefined;
  const { rootKind, folderKind, insideTarget, marked, mode } = destination;
  if (rootKind === "link" || folderKind === "link") return "the destination, or its folder of the copies, is a link";
  if (insideTarget) return "the destination is, or lies inside, the folder";
  if (rootKind === "other" || folderKind === "other") return "the destination is not a folder";
  if (folderKind === "folder" && !marked) return `the folder of the copies exists without the mark ${MARK}`;
  if (folderKind === "folder" && mode !== 0o700) return "the folder of the copies exists with another mode than 0700";
  return undefined;
}

export interface CheckoutPlan {
  readonly folder: string;
  readonly reasons: readonly string[];
  /** The outputs to copy, and the folder they go to. */
  readonly copies: readonly string[];
  readonly destination: string | undefined;
  readonly oldCopies: readonly string[];
  /** The old copies that stayed although the checkout is gone. */
  readonly oldCopiesLeft?: readonly string[];
}

/** What the command prints for a checkout that was judged; `removed` once the folder is gone. */
export function checkoutLines(plan: CheckoutPlan, apply: boolean, removed: boolean): string[] {
  if (plan.reasons.length > 0) return [...plan.reasons.map((reason) => `keep ${plan.folder}: ${reason}`), ...(apply ? [] : oldCopyLines(plan, "old copy, would be removed with the checkout:"))];
  const copy = removed ? "copied" : "would copy";
  return [
    ...plan.copies.map((name) => `${copy} ${name} to ${plan.destination ?? ""}`),
    ...oldCopyLines(plan, removed ? "removed old copy" : "would remove old copy"),
    ...(plan.oldCopiesLeft ?? []).map((path) => `old copy not removed: ${path}`),
    `${removed ? "removed" : "would remove"} ${plan.folder}`,
    ...(apply
      ? []
      : [
          `not checked, and removed with it: the hooks, info/exclude and configuration of ${plan.folder}/.git; other clones that borrow its objects are not looked for`,
          "nothing was written or removed: --apply does it",
        ]),
  ];
}

function oldCopyLines(plan: CheckoutPlan, what: string): string[] {
  return plan.oldCopies.map((path) => `${what} ${path}`);
}
