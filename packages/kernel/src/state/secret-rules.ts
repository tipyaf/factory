import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { SECRET_ALLOW_FILE, secretRules } from "../check/secrets.ts";

/** The secret rules of a checkout: its allow file, this process's environment and today (UTC). */
export async function loadSecretRules(root: string): Promise<ReturnType<typeof secretRules>> {
  const allowText = await readFile(join(root, SECRET_ALLOW_FILE), "utf8").catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  });
  return secretRules({ env: process.env, allowText, today: new Date().toISOString().slice(0, 10) });
}
