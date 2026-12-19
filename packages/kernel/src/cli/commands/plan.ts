import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readPlan, storyCounts } from "../../loop/plan-file.ts";
import { renderPlanTables } from "../../spec/plan-render.ts";
import type { Problem } from "../../spec/read.ts";
import { findFactoryRoot } from "../../spec/project.ts";
import { nodeFs } from "../node-fs.ts";
import { EXIT, type Command } from "../registry.ts";

const USAGE = "usage: fx plan check [--json]\n       fx plan render [--json]\n";
const WAVES = "docs/bootstrap/03-waves.md";

/** `fx plan` (REQ-044/S-2). */
export const planCommand: Command = {
  name: "plan",
  summary: "Check or render the lot tables of 03-waves from the plan: plan check, plan render",
  async run(context) {
    const json = context.json || context.args.includes("--json");
    const args = context.args.filter((arg) => arg !== "--json");
    const [action, ...extra] = args;
    if ((action !== "check" && action !== "render") || extra.length > 0) {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    const root = await findFactoryRoot(process.cwd(), nodeFs);
    if (root === undefined) {
      context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
      return EXIT.usage;
    }
    const wavesPath = join(root, WAVES);
    const doc = await nodeFs.readText(wavesPath);
    if (doc === undefined) {
      context.stderr(`${WAVES} cannot be read\n`);
      return EXIT.usage;
    }
    const read = await readPlan(root);
    let problems: Problem[] = [...read.problems];
    if (read.plan !== undefined) {
      const requests = [...new Set(read.plan.lots.flatMap((lot) => lot.requests))];
      const rendered = renderPlanTables(doc, read.plan, await storyCounts(root, requests));
      problems = [...rendered.problems];
      if (problems.length === 0 && rendered.text !== doc) {
        if (action === "render") await writeFile(wavesPath, rendered.text);
        else problems.push({ code: "PLAN_TABLES_STALE", message: `the tables of ${WAVES} differ from the plan; run fx plan render`, line: 1 });
      }
    }
    const ok = problems.length === 0;
    if (json) {
      context.stdout(JSON.stringify({ ok, problems }) + "\n");
      if (!ok) context.stderr(problems.map((p) => `${p.code}: ${p.message}\n`).join(""));
    } else if (!ok) {
      context.stderr(problems.map((p) => `${p.code}: ${p.message}\n`).join(""));
    } else {
      context.stdout(action === "render" ? `${WAVES} rendered\n` : "plan tables are current\n");
    }
    return ok ? EXIT.ok : EXIT.problems;
  },
};
