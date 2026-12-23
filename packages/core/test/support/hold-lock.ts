/** A child process of the lock tests: it takes the lock of the folder it is given, says how that went, and stays alive. */
import { takeLock } from "../../src/db/database.ts";

const [folder = ""] = process.argv.slice(2);
const lock = takeLock(folder);
// This listener also keeps the process alive, for as long as the test is there.
process.once("disconnect", () => {
  process.exit();
});
process.send?.(lock.ok ? "held" : JSON.stringify(lock.problems));
