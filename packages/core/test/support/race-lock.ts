/**
 * A child process of the lock tests: it says `ready`, then at each number it receives, takes the lock of its folder at that time
 * and says `held` or the problem codes; at `release`, it frees the lock it holds, if any, and says `released`.
 */
import { takeLock } from "../../src/db/database.ts";

const [folder = ""] = process.argv.slice(2);
let release = (): void => undefined;

function take(at: number): string {
  // A busy wait: a timer would spread the starts over several milliseconds.
  while (Date.now() < at);
  const lock = takeLock(folder);
  if (!lock.ok) return lock.problems.map((problem) => problem.code).join();
  release = () => {
    lock.release();
  };
  return "held";
}

process.on("message", (order: unknown) => {
  if (typeof order === "number") {
    process.send?.(take(order));
    return;
  }
  release();
  release = () => undefined;
  process.send?.("released");
});
process.once("disconnect", () => {
  process.exit();
});
process.send?.("ready");
