import { chmod, lstat, mkdir, mkdtemp, open, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { readStatusToken } from "../../../src/engine/box-status.ts";

const TOKEN = `github_pat_${"A".repeat(82)}`;

it("REQ-048/S-2/AC-2 refuses a token file that is swapped for another regular file between the checks and the open", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "fx-status-opened-"));
  try {
    const secrets = join(root, "factory-box", "secrets");
    await mkdir(secrets, { recursive: true });
    await chmod(join(root, "factory-box"), 0o755);
    await chmod(secrets, 0o750);
    const file = join(secrets, "status-token");
    const swapped = join(root, "swapped");
    for (const path of [file, swapped]) {
      await writeFile(path, `${TOKEN}\n`);
      await chmod(path, 0o440);
    }
    const expected = { uid: process.getuid?.() ?? 0, gid: (await lstat(swapped)).gid };

    // The open port hands out the other file: a regular file with the same content, but not the one that was checked.
    const result = await readStatusToken(file, root, expected, (_path, flags) => open(swapped, flags));

    expect(result).not.toHaveProperty("token");
    expect(result).toEqual({ problems: [expect.objectContaining({ code: "BOX_TOKEN_UNSAFE" })] });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
