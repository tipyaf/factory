export type Usage = {
  input: number | null;
  cacheWrite: number | null;
  cacheRead: number | null;
  output: number | null;
};

export type CategoryResult =
  | { status: "match"; library: number; engine: number }
  | { status: "mismatch"; library: number; engine: number }
  | { status: "missing"; library: null; engine: number }
  | { status: "absent"; library: number | null; engine: null };

export type UsageComparison = {
  input: CategoryResult;
  cacheWrite: CategoryResult;
  cacheRead: CategoryResult;
  output: CategoryResult;
  ok: boolean;
};

function compareCategory(library: number | null, engine: number | null): CategoryResult {
  if (engine === null) return { status: "absent", library, engine };
  if (library === null) return { status: "missing", library, engine };
  return { status: library === engine ? "match" : "mismatch", library, engine };
}

export function compareUsage(library: Usage, engine: Usage): UsageComparison {
  const input = compareCategory(library.input, engine.input);
  const cacheWrite = compareCategory(library.cacheWrite, engine.cacheWrite);
  const cacheRead = compareCategory(library.cacheRead, engine.cacheRead);
  const output = compareCategory(library.output, engine.output);
  const ok = [input, cacheWrite, cacheRead, output].every(
    (result) => result.status !== "mismatch" && result.status !== "missing",
  );
  return { input, cacheWrite, cacheRead, output, ok };
}
