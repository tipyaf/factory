import { appendFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { appendRecord } from "../../src/state/records.ts";

/**
 * A process that writes in a record file (REQ-074/S-5).
 * `node record-writer.ts add <file> <record>`: adds the record as `fx` does.
 * `node record-writer.ts add-at <file> <record> <time>`: the same, at this time (`Date.now()`), once it has loaded its code.
 * `node record-writer.ts pieces <file> <text> <end>`: writes the text in 20 pieces over a second, then the end with its newline.
 * `node record-writer.ts endless <file> <text>`: writes the text again and again and never ends the line.
 */

const PIECES = 20;
const EVERY_MS = 50;

const [mode, file = "", text = "", end = ""] = process.argv.slice(2);

if (mode === "add") {
  await appendRecord(file, JSON.parse(text));
} else if (mode === "add-at") {
  await sleep(Number(end) - Date.now());
  await appendRecord(file, JSON.parse(text));
} else if (mode === "endless") {
  appendFileSync(file, text);
  setInterval(() => {
    appendFileSync(file, text);
  }, EVERY_MS);
} else {
  const size = Math.ceil(text.length / PIECES);
  let from = 0;
  const timer = setInterval(() => {
    if (from < text.length) {
      appendFileSync(file, text.slice(from, from + size));
      from += size;
      return;
    }
    clearInterval(timer);
    appendFileSync(file, `${end}\n`);
  }, EVERY_MS);
}
