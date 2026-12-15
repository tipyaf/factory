#!/usr/bin/env node
// Plain JavaScript on purpose: a Node too old to load .ts files must still run this and say why it stops.
import { readFileSync } from "node:fs";
import process from "node:process";
import { URL } from "node:url";

function parts(text) {
  const found = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(text);
  return found === null ? undefined : [Number(found[1]), Number(found[2] ?? 0), Number(found[3] ?? 0)];
}

function compare(left, right) {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return 0;
}

function refusal() {
  let range;
  try {
    range = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).engines?.node;
  } catch {
    return undefined;
  }
  if (typeof range !== "string") return undefined;
  let lower;
  let upper;
  for (const part of range.trim().split(/\s+/)) {
    const found = /^(>=|<)(.+)$/.exec(part);
    const bound = found === null ? undefined : parts(found[2]);
    if (found === null || bound === undefined) continue;
    if (found[1] === ">=") lower = bound;
    else upper = bound;
  }
  if (lower === undefined) return undefined;
  const running = parts(process.versions.node);
  if (running === undefined) return undefined;
  if (compare(running, lower) >= 0 && (upper === undefined || compare(running, upper) < 0)) return undefined;
  return (
    "fx cannot run here: 1 problem(s)\n" +
    `- Node ${process.versions.node} runs fx; packages/kernel/package.json asks for ${range.trim()}. Fix: use Node ${lower.join(".")}\n`
  );
}

const message = refusal();
if (message !== undefined) {
  process.stderr.write(message);
  process.exitCode = 2;
} else {
  await import("../src/cli/main.ts");
}
