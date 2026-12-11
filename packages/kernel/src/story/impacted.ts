export interface ImpactedInput {
  /** Each file of the component with the files its relative imports name. */
  readonly imports: Readonly<Record<string, readonly string[]>>;
  readonly changed: readonly string[];
  readonly testFiles: readonly string[];
}

/** Test files whose import closure holds a changed file, sorted; changed test files are left out. Pure. */
export function impactedTests(input: ImpactedInput): string[] {
  const changed = new Set(input.changed);
  const impacted: string[] = [];
  for (const test of new Set(input.testFiles)) {
    if (changed.has(test)) continue;
    const seen = new Set<string>([test]);
    const pending = [test];
    let hit = false;
    while (!hit) {
      const file = pending.pop();
      if (file === undefined) break;
      for (const next of input.imports[file] ?? []) {
        if (changed.has(next)) hit = true;
        if (!seen.has(next)) {
          seen.add(next);
          pending.push(next);
        }
      }
    }
    if (hit) impacted.push(test);
  }
  return impacted.sort();
}
