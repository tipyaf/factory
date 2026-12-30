/**
 * A program: `<checkout> <name> hold|try`. REQ-083/S-1/AC-1, another process that asks for the lock `name` without waiting.
 * It prints `held` or `refused`. With `hold` it then keeps the lock until it is killed; with `try` it ends at once.
 */
import { takeLock } from "../../src/state/held-lock.ts";

const [root = "", name = "", mode = ""] = process.argv.slice(2);
const lock = await takeLock(root, name, 0);
console.log(lock === undefined ? "refused" : "held");
if (mode === "hold") setInterval(() => lock, 1000);
else lock?.release();
