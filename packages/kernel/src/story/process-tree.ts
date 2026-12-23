export interface ProcessRow {
  readonly pid: number;
  readonly ppid: number;
  readonly pgid: number;
  /** When the process started: with the pid, it names one process. */
  readonly start: string;
}

const PS_LINE = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+([A-Z][a-z]{2}\s+[A-Z][a-z]{2}\s+\d{1,2}\s+\d\d:\d\d:\d\d\s+\d{4})\s*$/;

/** Reads `ps -axo pid=,ppid=,pgid=,lstart=`; a line of another form is left out. Pure. */
export function parsePs(text: string): ProcessRow[] {
  return text.split("\n").flatMap((line) => {
    const match = PS_LINE.exec(line);
    if (match === null) return [];
    return [{ pid: Number(match[1]), ppid: Number(match[2]), pgid: Number(match[3]), start: match[4] ?? "" }];
  });
}

/** Reads one `/proc/<pid>/stat`; the program name may hold spaces and `)`. Pure. */
export function parseProcStat(text: string, bootId: string): ProcessRow | undefined {
  const pid = /^(\d+) \(/.exec(text)?.[1];
  const end = text.lastIndexOf(")");
  // fields[0] is field 3 of proc(5): state, ppid, pgrp, ... and starttime, field 22
  const fields = text.slice(end + 1).trim().split(/\s+/);
  const [ppid, pgid, ticks] = [fields[1], fields[2], fields[19]];
  if (pid === undefined || end < 0 || ppid === undefined || pgid === undefined || ticks === undefined) return undefined;
  if (![ppid, pgid, ticks].every((field) => /^\d+$/.test(field))) return undefined;
  return { pid: Number(pid), ppid: Number(ppid), pgid: Number(pgid), start: `${bootId}/${ticks}` };
}

/** The processes of a run in `table`, never the kernel itself. Pure. */
export function runTree(input: {
  readonly table: readonly ProcessRow[];
  /** The rows returned at earlier readings. */
  readonly known: readonly ProcessRow[];
  /** `null` once the engine has ended. */
  readonly engine: number | null;
  readonly self: { readonly pid: number; readonly pgid: number };
}): ProcessRow[] {
  const { table, known, engine, self } = input;
  const byPid = new Map(table.map((row) => [row.pid, row]));
  const found = new Map<number, ProcessRow>();
  const add = (row: ProcessRow): void => {
    if (row.pid === self.pid || found.has(row.pid)) return;
    found.set(row.pid, row);
    for (const child of table) if (child.ppid === row.pid) add(child);
  };

  const alive = known.flatMap((row) => {
    const now = byPid.get(row.pid);
    return now?.start === row.start ? [now] : [];
  });
  const running = engine === null ? undefined : byPid.get(engine);
  const roots = running === undefined ? alive : [running, ...alive];
  roots.forEach(add);

  // a number is given again only once its group is empty: another start under the leader's pid means another group
  const ended = known.filter((row) => row.pgid === row.pid && (byPid.get(row.pid)?.start ?? row.start) === row.start);
  const leaders = new Set([...roots, ...ended].filter((row) => row.pgid === row.pid).map((row) => row.pid));
  leaders.delete(self.pgid);
  for (const row of table) if (leaders.has(row.pgid)) add(row);
  return [...found.values()];
}
