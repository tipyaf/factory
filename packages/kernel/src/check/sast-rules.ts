import type { SastRule, SastRuleSet } from "./sast.ts";

// Each line is given in parts, so that no tracked file holds a sample that a rule reports.
const file = (name: string, ...lines: readonly (readonly string[])[]) => ({
  name,
  text: (): string => lines.map((parts) => `${parts.join("")}\n`).join(""),
});

const rule = (id: string, files: SastRule["canary"]["files"], found = files.map((item) => item.name)): SastRule => ({ id, canary: { files, found } });

const fromChildProcess = (clause: string): readonly string[] => ["import ", clause, ' from "node:child_process";'];

const shellCanary = (name: string, clause: string, call: string) =>
  file(name, fromChildProcess(clause), ["export function list", "(folder: string) {"], ["  ", call, "(`ls ${folder}`);"], ["}"]);

const HELPER = "canary-helper.ts";

export const SAST_RULE_SET: SastRuleSet = {
  rules: [
    rule("shell-from-value", [
      shellCanary("canary-shell-named.ts", "{ exec }", "exec"),
      shellCanary("canary-shell-renamed.ts", "{ exec as start }", "start"),
      shellCanary("canary-shell-namespace.ts", "* as processes", "processes.exec"),
      shellCanary("canary-shell-default.ts", "processes", "processes.exec"),
    ]),
    rule("code-from-value", [
      file(
        "canary-code-node.ts",
        fromChildProcess("{ execFile }"),
        ["export function show", "(name: string) {"],
        ["  execFile", '("node", ["-e", `console.log(${name})`]);'],
        ["}"],
      ),
      file(
        "canary-code-sh.ts",
        fromChildProcess("{ execFile }"),
        ["export function show", "(name: string) {"],
        ["  execFile", '("sh", ["-c", `echo ${name}`]);'],
        ["}"],
      ),
    ]),
    rule(
      "shell-through-helper",
      [
        file(
          HELPER,
          fromChildProcess("{ spawn }"),
          ["export function startProgram", "(program: string, args: string[]) {"],
          ["  return spawn", "(program, args);"],
          ["}"],
        ),
        file(
          "canary-helper-caller.ts",
          ['import { startProgram } from "./canary-helper.ts";'],
          ["export function caller", "() {"],
          ["  return startProgram", '("sh", ["-c", "true"]);'],
          ["}"],
        ),
      ],
      [HELPER],
    ),
    rule("secret-to-fast-hash", [
      file(
        "canary-hash.ts",
        ["import { createHash }", ' from "node:crypto";'],
        ["export function digest", "(password: string) {"],
        ["  return createHash", '("sha256").update', '(password).digest("hex");'],
        ["}"],
      ),
    ]),
    rule("promisified-exec", [
      file(
        "canary-promisify.ts",
        fromChildProcess("{ exec as start }"),
        ["import { promisify }", ' from "node:util";'],
        ["export const run = promisify", "(start);"],
      ),
    ]),
  ],
};
