import { mkdir, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { BOX_PNPM, installSandbox } from "../check/box-install.ts";
import { installSpawn, runInstall } from "../loop/box-install.ts";

/** Installs `main`'s dependencies in the runner clone, in the install window. Returns the exit code. */
async function main(args: readonly string[]): Promise<number> {
  if (args.length !== 2) {
    process.stderr.write("usage: node box-install-main.ts <work> <store>\n");
    return 2;
  }
  const [work = "", store = ""] = args;
  const home = os.homedir();
  const proxyDir = `${work}.proxy`;
  const sandbox = installSandbox({ pnpm: BOX_PNPM, work, store, home, socket: path.posix.join(proxyDir, "registry.sock") }, process.platform);
  if ("problems" in sandbox) {
    for (const problem of sandbox.problems) process.stderr.write(`${problem.code}: ${problem.message}\n`);
    return 2;
  }
  try {
    await rm(proxyDir, { recursive: true, force: true });
    await mkdir(store, { recursive: true, mode: 0o700 });
    const result = await runInstall(work, store, {
      platform: process.platform,
      pnpm: BOX_PNPM,
      home,
      proxyDir,
      connect: (host, port) => net.connect({ host, port }),
      spawn: installSpawn,
    });
    process.stdout.write(`install code=${String(result.code)} timedOut=${String(result.timedOut)} tunnels=${String(result.tunnels)} refused=${String(result.refused)}\n`);
    return result.code === 0 && !result.timedOut ? 0 : 1;
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
}

process.exitCode = await main(process.argv.slice(2));
