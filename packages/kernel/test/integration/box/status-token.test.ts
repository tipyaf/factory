import { chmod, type FileHandle, link, lstat, mkdir, mkdtemp, open, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readStatusToken } from "../../../src/engine/box-status.ts";

const TOKEN = `github_pat_${"A".repeat(82)}`;

interface TokenDir {
  /** The fresh folder `T`, the `from` of the read. */
  readonly root: string;
  readonly file: string;
  readonly other: string;
  readonly expected: { readonly uid: number; readonly gid: number };
}

async function tokenFile(path: string, content: string): Promise<void> {
  await writeFile(path, content);
  await chmod(path, 0o440);
}

/** Runs `fn` with AC-2's folder `T` (the file holding `content`, or no file) and always removes it afterwards. */
async function withTokenDir<T>(content: string | null, fn: (dir: TokenDir) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(await realpath(tmpdir()), "fx-status-token-"));
  try {
    const box = join(root, "factory-box");
    const secrets = join(box, "secrets");
    await mkdir(secrets, { recursive: true });
    await chmod(box, 0o755);
    await chmod(secrets, 0o750);
    const file = join(secrets, "status-token");
    const other = join(root, "other");
    await tokenFile(other, `${TOKEN}\n`);
    if (content !== null) await tokenFile(file, content);
    const expected = { uid: process.getuid?.() ?? 0, gid: (await lstat(other)).gid };
    return await fn({ root, file, other, expected });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

type Result = Record<string, unknown>;

/** The problems as code and message only. */
function plain(result: unknown): readonly { readonly code: string; readonly message: string }[] {
  const problems = ((result as Result)["problems"] ?? []) as readonly { readonly code: string; readonly message: string }[];
  return problems.map((problem) => ({ code: problem.code, message: problem.message }));
}

describe("readStatusToken", () => {
  it("REQ-048/S-2/AC-2 returns the token of a valid file without its newline", async () => {
    await withTokenDir(`${TOKEN}\n`, async ({ root, file, expected }) => {
      const result = (await readStatusToken(file, root, expected)) as Result;
      expect(result["problems"]).toBeUndefined();
      expect(result["token"]).toBe(TOKEN);
    });
  });

  it("REQ-048/S-2/AC-2 refuses a link in place of the file or of its folder, and a hard link to the file", async () => {
    await withTokenDir(null, async ({ root, file, other, expected }) => {
      await symlink(other, file);
      const result = (await readStatusToken(file, root, expected)) as Result;
      expect(result["token"], "b").toBeUndefined();
      expect(plain(result), "b").toContainEqual({ code: "BOX_TOKEN_UNSAFE", message: `${file} is a link` });
    });
    await withTokenDir(`${TOKEN}\n`, async ({ root, file, expected }) => {
      const secrets = join(root, "factory-box", "secrets");
      const elsewhere = join(root, "elsewhere");
      await rename(secrets, elsewhere);
      await symlink(elsewhere, secrets);
      const result = (await readStatusToken(file, root, expected)) as Result;
      expect(result["token"], "c").toBeUndefined();
      expect(plain(result), "c").toContainEqual({ code: "BOX_TOKEN_UNSAFE", message: `${secrets} is a link` });
    });
    await withTokenDir(`${TOKEN}\n`, async ({ root, file, expected }) => {
      await link(file, join(root, "hard"));
      const result = (await readStatusToken(file, root, expected)) as Result;
      expect(result["token"], "g").toBeUndefined();
      expect(plain(result), "g").toEqual([{ code: "BOX_TOKEN_UNSAFE", message: `${file} has 2 links` }]);
    });
  });

  it("REQ-048/S-2/AC-2 refuses a classic token, two token lines and no file, without quoting the content", async () => {
    const invalid = { code: "BOX_TOKEN_INVALID", message: "the status token is not one fine-grained personal access token line" };
    for (const [name, content] of [
      ["d", `ghp_${"B".repeat(36)}`],
      ["e", `${TOKEN}\n${TOKEN}\n`],
    ] as const) {
      await withTokenDir(content, async ({ root, file, expected }) => {
        const result = (await readStatusToken(file, root, expected)) as Result;
        expect(result["token"], name).toBeUndefined();
        expect(plain(result), name).toEqual([invalid]);
        expect(JSON.stringify(result["problems"]), name).not.toContain("ghp_");
        expect(JSON.stringify(result["problems"]), name).not.toContain("github_pat_");
      });
    }
    await withTokenDir(null, async ({ root, file, expected }) => {
      const result = (await readStatusToken(file, root, expected)) as Result;
      expect(result["token"], "f").toBeUndefined();
      expect(plain(result), "f").toEqual([
        { code: "BOX_TOKEN_MISSING", message: `${file} does not exist; the user installs the status token (REQ-048 runbook)` },
      ]);
    });
  });

  it("REQ-048/S-2/AC-2 names only the error code of an open that fails, meets a link swapped in after the check, or gets another file", async () => {
    await withTokenDir(`${TOKEN}\n`, async ({ root, file, expected }) => {
      const denied = (): Promise<never> =>
        Promise.reject(Object.assign(new Error(`EACCES: permission denied, open '${file}'`), { code: "EACCES" }));
      const result = (await readStatusToken(file, root, expected, denied)) as Result;
      expect(result["token"], "h").toBeUndefined();
      expect(plain(result), "h").toEqual([{ code: "BOX_TOKEN_UNREADABLE", message: `${file} cannot be opened: EACCES` }]);
    });
    await withTokenDir(`${TOKEN}\n`, async ({ root, file, other, expected }) => {
      const swapping = async (path: string, flags: number): Promise<FileHandle> => {
        await rm(path);
        await symlink(other, path);
        return open(path, flags);
      };
      const result = (await readStatusToken(file, root, expected, swapping)) as Result;
      expect(result["token"], "i").toBeUndefined();
      expect(plain(result), "i").toEqual([{ code: "BOX_TOKEN_UNREADABLE", message: `${file} cannot be opened: ELOOP` }]);
    });
    await withTokenDir(`${TOKEN}\n`, async ({ root, file, other, expected }) => {
      // The open port hands out another regular file with the same content: not the one that was checked.
      const result = (await readStatusToken(file, root, expected, (_path, flags) => open(other, flags))) as Result;
      expect(result["token"], "j").toBeUndefined();
      expect(plain(result).map((problem) => problem.code), "j").toEqual(["BOX_TOKEN_UNSAFE"]);
    });
  });
});
