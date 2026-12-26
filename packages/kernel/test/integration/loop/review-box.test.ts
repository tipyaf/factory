import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { boxPorts } from "../../../src/loop/review-box.ts";
import { git } from "../../support/story-repo.ts";

/** REQ-070/S-2: the ports of the box, with a `limactl` that runs what it is given on this machine. */

const BOX = "box-of-this-test";
const LIMIT = 2 * 1024 * 1024;

/** The box has the tools of GNU: `stat -c`, and a `head -c` that reads not one byte more. */
const GNU: Readonly<Record<string, string>> = {
  stat: '[ "$1 $2" = "-c %a" ] || exit 2\nexec /usr/bin/stat -f %Lp "$3"\n',
  head: '[ "$1" = "-c" ] || exit 2\n[ "$2" -eq 0 ] || exec dd bs=1 count="$2" 2>/dev/null\n',
};

let folder = "";
const path = (name: string): string => join(folder, name);

async function write(files: Readonly<Record<string, string | Uint8Array>>, mode = 0o644): Promise<void> {
  for (const [name, content] of Object.entries(files)) {
    await mkdir(dirname(path(name)), { recursive: true });
    await writeFile(path(name), content, { mode });
  }
}

beforeEach(async () => {
  folder = await realpath(await mkdtemp(join(tmpdir(), "fx-review-box-")));
  const limactl = `[ "$1 $2 $3 $4 $5" = "shell --workdir / ${BOX} --" ] || exit 255\nshift 5\nexec "$@"\n`;
  const tools = { limactl, ...(process.platform === "darwin" ? GNU : {}) };
  await write(Object.fromEntries(Object.entries(tools).map(([name, text]) => [`bin/${name}`, `#!/bin/sh\n${text}`])), 0o755);
  vi.stubEnv("PATH", [path("bin"), dirname(process.execPath), process.env["PATH"] ?? ""].join(delimiter));
  vi.stubEnv("FACTORY_BOX_NAME", BOX);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(folder, { recursive: true, force: true });
});

describe("REQ-070/S-2 the ports of the box", () => {
  it("REQ-070/S-2/AC-1 puts files whole in a folder that is read only, and gets a plain file of 2 MiB at most", async () => {
    const files = new Map([
      ["findings.json", Buffer.from([0, 255, 10, 0, 13, 10, 65])],
      ["lib/src/a file.ts", Buffer.from("é\n\nno last newline")],
      ["empty", Buffer.alloc(0)],
    ]);
    await boxPorts.put(path("input"), new Map([...files].map(([name]) => [name, Buffer.from("of the first time")])));
    await chmod(path("input"), 0o555);
    try {
      await boxPorts.put(path("input"), files);
      expect((await stat(path("input"))).mode & 0o777).toBe(0o555);
    } finally {
      await chmod(path("input"), 0o755);
    }
    expect((await readdir(path("input"), { recursive: true })).sort()).toEqual(["empty", "findings.json", "lib", "lib/src", "lib/src/a file.ts"]);
    for (const [name, bytes] of files) {
      expect(await readFile(path(`input/${name}`)), name).toEqual(bytes);
      expect(await boxPorts.get(path(`input/${name}`)), name).toEqual(bytes);
    }

    const most = Buffer.alloc(LIMIT, "0123456789\0");
    await write({ most, over: Buffer.concat([most, Buffer.from("1")]) });
    await symlink(path("input/findings.json"), path("link"));
    expect(Buffer.compare((await boxPorts.get(path("most"))) ?? Buffer.alloc(0), most)).toBe(0);
    for (const name of ["over", "link", "input", "absent"]) expect(await boxPorts.get(path(name)), name).toBeUndefined();

    vi.stubEnv("FACTORY_BOX_NAME", "another-box");
    await expect(boxPorts.get(path("most"))).rejects.toThrow("the box does not answer");
  });

  it("REQ-070/S-2/AC-1 runs the proofs with the kernel of main, installed apart once, and never with the one of the change", async () => {
    const SOURCES = "packages/kernel/src/cli";
    const kernel = (of: string): Record<string, string> => ({
      [`${SOURCES}/box-install-main.ts`]: [
        'import { appendFileSync, mkdirSync } from "node:fs";',
        'const [work = "", store = ""] = process.argv.slice(2);',
        "mkdirSync(`${work}/node_modules`);",
        `appendFileSync(\`\${work}/../installs\`, \`${of} \${work} \${store}\\n\`);`,
      ].join("\n"),
      [`${SOURCES}/review-replay-main.ts`]: [
        'import { readFileSync } from "node:fs";',
        "const [folder] = process.argv.slice(2);",
        `console.log(JSON.stringify([{ of: "${of}", program: import.meta.filename, runs: JSON.parse(readFileSync(\`\${folder}/runs.json\`, "utf8")) }]));`,
      ].join("\n"),
    });
    const inFolder = (name: string, files: Readonly<Record<string, string>>): Record<string, string> => Object.fromEntries(Object.entries(files).map(([file, text]) => [`${name}/${file}`, text]));
    const root = path("root");
    await write(inFolder("root", { "package.json": '{ "type": "module" }\n', ...kernel("main") }));
    await git(["init", "-q", "-b", "main"], root);
    for (const [name, value] of [["user.name", "Ada"], ["user.email", "ada@example.com"]] as const) await git(["config", name, value], root);
    const commit = async (message: string): Promise<void> => {
      await git(["add", "-A"], root);
      await git(["commit", "-q", "-m", message], root);
    };
    await commit("main");
    await git(["update-ref", "refs/remotes/origin/main", "HEAD"], root);
    await write(inFolder("root", kernel("change")));
    await commit("change");
    for (const clone of ["repo", "installed", "kernel"]) await write(inFolder(`review/${clone}`, kernel("change")));
    vi.spyOn(process, "cwd").mockReturnValue(root);

    const review = path("review");
    for (const command of ["first", "second"]) {
      const runs = [{ command, state: "head" }] as const;
      expect(await boxPorts.replay(review, runs)).toEqual([{ of: "main", program: join(review, "main", SOURCES, "review-replay-main.ts"), runs }]);
    }
    expect(await readFile(join(review, "installs"), "utf8")).toBe(`main ${join(review, "main")} ${join(review, "store")}\n`);
  });
});
