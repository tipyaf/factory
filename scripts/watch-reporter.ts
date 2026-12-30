/**
 * A Vitest reporter for scripts/watch-run.ts: it writes how far the run is to the file named by FX_WATCH_PROGRESS, which
 * the watcher sets. Without the variable it writes nothing.
 */
import { renameSync, writeFileSync } from "node:fs";
import { relative } from "node:path";
import type { Reporter, TestModule, TestSpecification } from "vitest/node";

export default class WatchReporter implements Reporter {
  private readonly progress = { filesTotal: 0, filesDone: 0, testsEnded: 0, running: new Set<string>() };
  private readonly file = process.env["FX_WATCH_PROGRESS"];

  constructor() {
    // Read once, then taken away: a run that a test starts never writes into the progress of the watched run.
    delete process.env["FX_WATCH_PROGRESS"];
  }

  onTestRunStart(specifications: readonly TestSpecification[]): void {
    this.progress.filesTotal = specifications.length;
    this.write();
  }

  /** A worker has taken the file: it is running before its import, which may be what hangs. */
  onTestModuleQueued(module: TestModule): void {
    this.progress.running.add(relative(process.cwd(), module.moduleId));
    this.write();
  }

  onTestModuleEnd(module: TestModule): void {
    this.progress.running.delete(relative(process.cwd(), module.moduleId));
    this.progress.filesDone += 1;
    this.write();
  }

  onTestCaseResult(): void {
    this.progress.testsEnded += 1;
    this.write();
  }

  /** A failed write never changes the result of the run: the watcher then has one sign less. */
  private write(): void {
    const file = this.file;
    if (file === undefined) return;
    try {
      writeFileSync(`${file}.part`, JSON.stringify({ ...this.progress, running: [...this.progress.running] }));
      renameSync(`${file}.part`, file);
    } catch {
      // The progress file is a help for the watcher, not a result.
    }
  }
}
