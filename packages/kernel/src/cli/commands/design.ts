import { dirname } from "node:path";
import { createInterface } from "node:readline";
import { runDesignSession } from "../../loop/design-session.ts";
import { validateDesign } from "../../loop/design-validate.ts";
import { git } from "../../git/git.ts";
import { REQUEST_TARGET } from "../../gate/required-items.ts";
import { findFactoryRoot } from "../../spec/project.ts";
import { commandActor } from "../actor.ts";
import { nodeFs } from "../node-fs.ts";
import { EXIT, type Command, type CommandContext } from "../registry.ts";

const USAGE = "usage:\n  fx design <REQ-nnn> [--no-gate]\n  fx design validate <REQ-nnn>\n";

/** Reads one line from stdin after showing the prompt; `undefined` at the end of input. */
function readLine(prompt: string, output: NodeJS.WritableStream): Promise<string | undefined> {
  return new Promise((resolve) => {
    const lines = createInterface({ input: process.stdin, output });
    lines.once("close", () => {
      resolve(undefined);
    });
    lines.question(prompt, (answer) => {
      resolve(answer);
      lines.close();
    });
  });
}

/** The main checkout of the repository `root` belongs to: `root` itself unless it is a linked worktree. */
async function mainCheckout(root: string): Promise<string> {
  try {
    const common = (await git(["rev-parse", "--path-format=absolute", "--git-common-dir"], root)).stdout.trim();
    return common === "" ? root : dirname(common);
  } catch {
    return root;
  }
}

/** `fx design <REQ-nnn> [--no-gate]`: the design session on a terminal (REQ-032/S-6). */
async function session(context: CommandContext, json: boolean, request: string, gate: boolean): Promise<number> {
  const found = await findFactoryRoot(process.cwd(), nodeFs);
  const root = found === undefined ? undefined : await mainCheckout(found);
  if (root === undefined) {
    context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
    return EXIT.usage;
  }
  if (gate && commandActor({ json, stdout: context.stdout }) === undefined) return EXIT.problems;
  const human = json ? context.stderr : context.stdout;
  const result = await runDesignSession({
    root,
    request,
    interactive: process.stdin.isTTY && process.stdout.isTTY,
    gate,
    say: (line) => {
      human(`${line}\n`);
    },
    ask: (prompt) => readLine(prompt, json ? process.stderr : process.stdout),
  });
  if (json) {
    context.stdout(JSON.stringify({ problems: result.problems.map(({ path, line, code, message }) => ({ path: path ?? "", line, code, message })) }) + "\n");
  } else {
    context.stdout(result.problems.map((item) => `${item.code} ${item.message}\n`).join(""));
  }
  return result.problems.length === 0 ? EXIT.ok : EXIT.problems;
}

/** `fx design validate <REQ-nnn>`: the human's validation of a gated design dossier (REQ-032/S-4). */
export const designCommand: Command = {
  name: "design",
  summary: "Design a request: design <REQ-nnn> [--no-gate] | design validate <REQ-nnn>",
  async run(context) {
    const json = context.json || context.args.includes("--json");
    const args = context.args.filter((arg) => arg !== "--json");
    const [action, request, ...rest] = args;
    if (action !== undefined && action !== "validate") {
      const noGate = request === "--no-gate" && rest.length === 0;
      if (!REQUEST_TARGET.test(action) || (request !== undefined && !noGate)) {
        context.stderr(USAGE);
        return EXIT.usage;
      }
      return session(context, json, action, !noGate);
    }
    if (action !== "validate" || request === undefined || rest.length > 0 || !REQUEST_TARGET.test(request)) {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    const found = await findFactoryRoot(process.cwd(), nodeFs);
    const root = found === undefined ? undefined : await mainCheckout(found);
    if (root === undefined) {
      context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
      return EXIT.usage;
    }
    const human = json ? context.stderr : context.stdout;
    const result = await validateDesign({
      root,
      request,
      interactive: process.stdin.isTTY && process.stdout.isTTY,
      agentRun: process.env["FX_AGENT_RUN"] !== undefined,
      now: new Date().toISOString(),
      say: (line) => {
        human(`${line}\n`);
      },
      confirm: (prompt) => readLine(prompt, json ? process.stderr : process.stdout),
    });
    const by = result.problems.length === 0 ? (await git(["config", "user.name"], root).then((out) => out.stdout.trim()).catch(() => "")) || "unknown" : undefined;
    if (json) {
      context.stdout(JSON.stringify({ validated: by !== undefined, target: request, ...(by === undefined ? {} : { by }), problems: result.problems.map(({ path, line, code, message }) => ({ path: path ?? "", line, code, message })) }) + "\n");
    } else if (by === undefined) {
      context.stdout(result.problems.map((item) => `${item.code} ${item.message}\n`).join(""));
    } else {
      context.stdout(`design validated ${request} by ${by}\n`);
    }
    return by === undefined ? EXIT.problems : EXIT.ok;
  },
};
