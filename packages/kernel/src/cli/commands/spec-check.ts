import { resolve } from "node:path";
import { checkProjectSpecs } from "../../spec/check.ts";
import { findFactoryRoot } from "../../spec/project.ts";
import { nodeFs } from "../node-fs.ts";
import { EXIT, type Command } from "../registry.ts";

const USAGE = "usage: fx spec check [request-folder]\n";

/** `fx spec check [path]`: checks rules and one request folder, or every request (REQ-002/S-6). */
export const specCommand: Command = {
  name: "spec",
  summary: "Check spec files: spec check [request-folder]",
  async run(context) {
    const [action, path, ...rest] = context.args;
    if (action !== "check" || rest.length > 0) {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    const cwd = process.cwd();
    const root = await findFactoryRoot(cwd, nodeFs);
    if (root === undefined) {
      context.stderr(`no .factory folder found in ${cwd} or above\n`);
      return EXIT.usage;
    }
    const folder = path === undefined ? undefined : resolve(cwd, path);
    if (folder !== undefined && !(await nodeFs.isDirectory(folder))) {
      context.stderr(`path not found: ${String(path)}\n`);
      return EXIT.usage;
    }
    const report = await checkProjectSpecs(root, folder, nodeFs);
    const problems = report.problems.map(({ path: file, line, code, message }) => ({ path: file ?? "", line, code, message }));
    if (context.json) {
      context.stdout(JSON.stringify({ problems }) + "\n");
    } else {
      const lines = problems.map((item) => `${item.path}:${String(item.line)} ${item.code} ${item.message}\n`);
      context.stdout(lines.join("") + `${String(problems.length)} problems in ${String(report.files)} files\n`);
    }
    return problems.length === 0 ? EXIT.ok : EXIT.problems;
  },
};
