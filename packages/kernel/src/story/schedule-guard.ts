/** What the guard of REQ-033/S-6 decides: which command lines it stops, and what a lease allows. Pure. */

export interface GuardProblem {
  readonly path: string;
  readonly line: number;
  readonly code: string;
  readonly message: string;
}

export type GuardView =
  | { readonly kind: "none" }
  | { readonly kind: "stale" }
  | { readonly kind: "live"; readonly token: string; readonly pid: number; readonly startedAt: string }
  | { readonly kind: "unsafe"; readonly problems: readonly { readonly code: string; readonly path: string; readonly message: string }[] };

/** The commands that never write the main checkout or run a stage. Everything else is guarded (fail closed). */
const UNGUARDED_COMMANDS: ReadonlySet<string> = new Set(["check", "inbox", "question", "red-check", "runs", "level", "schedule", "status"]);

const UNGUARDED_SUBCOMMANDS: Readonly<Record<string, ReadonlySet<string>>> = {
  gate: new Set(["status", "override"]),
  story: new Set(["status"]),
  spec: new Set(["check"]),
  design: new Set(["validate"]),
  plan: new Set(["check"]),
  context: new Set(["report"]),
  box: new Set(["status", "shell", "reach", "accept-risk"]),
};

export function isGuarded(name: string, args: readonly string[]): boolean {
  if (UNGUARDED_COMMANDS.has(name)) return false;
  const sub = args[0];
  return !(sub !== undefined && UNGUARDED_SUBCOMMANDS[name]?.has(sub) === true);
}

/** The living children listed in `children.json`, and the token of the scheduler that listed them. */
export interface LeftChildren {
  readonly token: string;
  readonly living: readonly { readonly request: string; readonly pid: number }[];
}

function leftChildProblems(left: LeftChildren | undefined, token: string | undefined): GuardProblem[] {
  const child = left?.living[0];
  if (child === undefined || token === left?.token) return [];
  return [
    {
      path: ".fx/scheduler/children.json",
      line: 1,
      code: "SCHEDULER_RUNNING",
      message: `a child of a scheduler that died is still running (${child.request}, pid ${String(child.pid)}) and owns the main checkout: wait for it to end`,
    },
  ];
}

/** The problems that stop a guarded command, given the view of the lease and the token the process was started with. */
export function guardVerdict(input: { readonly view: GuardView; readonly token: string | undefined; readonly left?: LeftChildren | undefined }): GuardProblem[] {
  const { view, token } = input;
  switch (view.kind) {
    case "none":
    case "stale":
      return leftChildProblems(input.left, token);
    case "unsafe":
      return view.problems.map(({ path, code, message }) => ({ path, line: 1, code, message }));
    case "live":
      if (token === view.token) return [];
      return [
        {
          path: ".fx/scheduler/lease.json",
          line: 1,
          code: "SCHEDULER_RUNNING",
          message: `a scheduler is running (pid ${String(view.pid)}, since ${view.startedAt}) and owns the main checkout: stop it with fx schedule stop, or run this through it`,
        },
      ];
  }
}

/** The problem of a guarded command of a person while a sync is under way or did not finish; `state sync` judges for itself (REQ-074/S-6). */
export function syncVerdict(input: { readonly name: string; readonly args: readonly string[]; readonly state: "none" | "dead" | "running" }): GuardProblem[] {
  if (input.state === "none" || (input.name === "state" && input.args[0] === "sync")) return [];
  const message = input.state === "running" ? "a `fx state sync` is running: wait for it to end" : "a sync did not finish: run `fx state sync`";
  return [{ path: ".fx/sync", line: 1, code: "SYNC_UNFINISHED", message }];
}

/** Whether `hold` or `resume` appends a record for a request in this state. */
export function controlChanges(name: "hold" | "resume", state: { readonly held: boolean; readonly blocked?: string }): boolean {
  return name === "hold" ? !state.held : state.held || state.blocked !== undefined;
}

/** What `fx schedule stop` does with the view of the lease: the pid to stop, or the problems that refuse. */
export function stopOutcome(view: GuardView): { readonly pid: number } | { readonly problems: GuardProblem[] } {
  if (view.kind === "live") return { pid: view.pid };
  if (view.kind === "unsafe") return { problems: guardVerdict({ view, token: undefined }) };
  const suffix = view.kind === "stale" ? " (its lease is stale)" : "";
  return { problems: [{ path: ".fx/scheduler/lease.json", line: 1, code: "SCHEDULE_NOT_RUNNING", message: `no scheduler is running here${suffix}` }] };
}

/** The text of a registered command: name and arguments joined by spaces, control characters removed, cut at 200 characters. */
export function commandText(name: string, args: readonly string[]): string {
  const joined = [name, ...args].join(" ");
  let printable = "";
  for (let index = 0; index < joined.length && printable.length < 200; index += 1) {
    const code = joined.charCodeAt(index);
    if (code > 0x1f && (code < 0x7f || code > 0x9f)) printable += joined.charAt(index);
  }
  return printable;
}
