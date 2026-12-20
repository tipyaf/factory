import { mkdtemp, realpath, rm } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { duplexPair } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startRegistryProxy } from "../../../src/loop/box-install.ts";

// The proxy's server is fed one connection through a stream pair: `listen` is stubbed, so no Unix socket is opened
// and the test runs on both platforms (the macOS check sandbox refuses a listening socket).

afterEach(() => {
  vi.restoreAllMocks();
});

/** Sends `request` to a fresh proxy and gives the first line of its answer and the proxy's counts at close. */
async function answerTo(request: string): Promise<{ status: string; tunnels: number; refused: number }> {
  const listen = vi.spyOn(net.Server.prototype, "listen").mockImplementation(function (this: net.Server, ...args: unknown[]) {
    const done = args.find((arg) => typeof arg === "function") as (() => void) | undefined;
    queueMicrotask(() => done?.());
    return this;
  });
  const folder = await mkdtemp(join(await realpath(tmpdir()), "fx-bipa-"));
  const connects: string[] = [];
  try {
    const proxy = await startRegistryProxy(join(folder, "registry.sock"), (host, port) => {
      connects.push(`${host}:${String(port)}`);
      return new net.Socket();
    });
    const server: net.Server | undefined = listen.mock.contexts[0] as net.Server | undefined;
    if (server === undefined) throw new Error("the proxy did not listen");
    const [client, side] = duplexPair();
    let text = "";
    client.on("data", (chunk: Buffer) => { text += chunk.toString("latin1"); });
    client.on("error", () => undefined);
    server.emit("connection", side);
    client.write(request);
    const end = Date.now() + 2_000;
    while (!text.includes("\r\n") && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 20));
    const counts = await proxy.close();
    client.destroy();
    expect(connects).toEqual([]);
    return { status: text.split("\r\n")[0] ?? "", ...counts };
  } finally {
    // A fresh spy per call: the next call's `contexts[0]` is then its own proxy's server, not this one.
    listen.mockRestore();
    await rm(folder, { recursive: true, force: true });
  }
}

describe("startRegistryProxy answers Node would give itself", () => {
  it("REQ-048/S-4/AC-2 refuses with 403 and counts a request with an unknown Expect header or no Host", async () => {
    const expectHeader = await answerTo(
      "GET http://registry.npmjs.org/ HTTP/1.1\r\nHost: registry.npmjs.org\r\nExpect: x-foo\r\n\r\n",
    );
    expect(expectHeader).toEqual({ status: "HTTP/1.1 403 Forbidden", tunnels: 0, refused: 1 });
    const noHost = await answerTo("GET http://example.com/ HTTP/1.1\r\n\r\n");
    expect(noHost).toEqual({ status: "HTTP/1.1 403 Forbidden", tunnels: 0, refused: 1 });
  });
});
