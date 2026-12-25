/**
 * A program: `<folder of a pull request>`. REQ-070/S-2, another command that is at work for the same pull request:
 * it holds the lock of the folder for two seconds, and writes nothing. It prints `inside` once it holds the lock.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { locked } from "../../src/loop/review-journal.ts";

await locked(process.argv[2] ?? "", async () => {
  console.log("inside");
  await sleep(2000);
  return {};
});
