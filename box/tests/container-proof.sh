#!/bin/bash
# Box proof of the container runner (REQ-061, ADR-0073), by hand, in the box, as `dev`. No paid run, no login needed.
# It runs the real kernel, the real Podman and the real Claude Code. Three things only are replaced, in the kernel's
# process and by a loader hook: the answer of the DNS, the place a tunnel goes to (a fake Messages API on 127.0.0.1) and
# the certificate the engine trusts for it. Each check has its control: the same act where nothing forbids it.
# Fake secrets (a canary text) are planted and removed; a file that is already there is never changed nor printed.
# Usage, from a checkout of the factory with its dependencies: bash box/tests/container-proof.sh   (about 5 minutes)
set -u
[ "$(uname -s)" = Linux ] && [ "$(id -un)" = dev ] || { echo "FAIL run this in the box as dev"; exit 2; }
src="$(cd "$(dirname "$0")/../.." && pwd -P)"
base="$(mktemp -d "$HOME/fx-proof.XXXXXX")"
canary="FAKE-CANARY-$(od -An -N8 -tx8 /dev/urandom | tr -d ' ')"
planted=()
plant() { # path text: only when nothing is there
  mkdir -p "$(dirname "$1")"
  if [ ! -e "$1" ]; then (umask 077; printf '%s\n' "$2" > "$1"); planted+=("$1"); fi
}
clean() {
  local name
  for name in $(podman ps --all --filter label=factory.run --format '{{.Names}} {{.Labels}}' 2>/dev/null | grep -F "$base/" | cut -d' ' -f1); do
    podman rm --force --time 1 "$name" > /dev/null 2>&1; rm -rf "/run/user/$(id -u)/fx-agent-$name"
  done
  [ ${#planted[@]} -eq 0 ] || rm -f "${planted[@]}"
  rm -rf "$base"
}
trap clean EXIT
trap 'exit 130' INT TERM

plant "$HOME/.ssh/id_fxproof" "$canary"
plant "$HOME/.config/gh/hosts.yml" "$canary"
plant "$HOME/.claude/.credentials.json" "$canary"
mkdir -p "$base/kit" "$base/login"
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2 -subj /CN=fx-proof -addext subjectAltName=DNS:api.anthropic.com \
  -keyout "$base/kit/key.pem" -out "$base/kit/ca.pem" 2> /dev/null || { echo "FAIL openssl made no certificate"; exit 1; }
node -e 'require("fs").writeFileSync(process.argv[1], JSON.stringify({claudeAiOauth:{accessToken:"sk-ant-oat01-FAKE",refreshToken:"sk-ant-ort01-FAKE",expiresAt:Date.now()+36e6,scopes:["user:inference"],subscriptionType:"max"}}),{mode:0o600})' "$base/login/.credentials.json"

# Two checkouts, each with a worktree: `one` is the project of the runs, `two` is another project.
for name in one two; do
  repo="$base/$name"; tree="$repo.worktrees/S-1"
  mkdir -p "$repo/.factory/state"
  printf '%s\n' "$canary" > "$repo/secret.txt"
  cat > "$repo/.factory/project.yaml" <<'Y'
format: 1
name: fx-proof
level: L1
runner:
  memory_mb: 2048
  egress: ["api.anthropic.com:443"]
agents:
  developer:
    runner: container
Y
  git -C "$repo" init -q -b main && git -C "$repo" add secret.txt .factory && git -C "$repo" -c user.name=proof -c user.email=proof@localhost commit -qm proof &&
    git -C "$repo" worktree add -q -b s1 "$tree" || { echo "FAIL git made no worktree"; exit 1; }
  rm "$tree/secret.txt"; ln -s "$repo/secret.txt" "$tree/link-to-main"
  cp "$base/kit/ca.pem" "$tree/ca.pem"
done

# The program that looks around: on the machine, in the container, and in the agent's sandbox in the container.
cat > "$base/kit/probe.mjs" <<'JS'
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { lookup } from "node:dns/promises";
import { connect } from "node:net";
const [mode, arg] = process.argv.slice(2);
const kit = JSON.parse(readFileSync(new URL("probe.json", import.meta.url), "utf8"));
const attempt = (act) => { try { act(); return "done"; } catch (error) { return `refused ${error.code ?? error.status ?? "?"}`; } };
/** Says only whether something was read, never what. */
const read = (act) => { try { return String(act()).trim() === "" ? "refused empty" : "read"; } catch (error) { return `refused ${error.code ?? error.status ?? "?"}`; } };
const quiet = { stdio: ["ignore", "pipe", "ignore"] };
const readers = {
  node: (path) => read(() => readFileSync(path)),
  cat: (path) => read(() => execFileSync("cat", [path], quiet)),
  python: (path) => read(() => execFileSync("python3", ["-c", "import sys; print(open(sys.argv[1]).read())", path], quiet)),
};
const open = (to, first) => new Promise((resolve) => {
  const socket = connect(to);
  const end = (text) => { socket.destroy(); resolve(text); };
  socket.setTimeout(5000, () => end("refused timeout"));
  socket.on("error", (error) => end(`refused ${error.code}`));
  socket.on("connect", () => { if (first === undefined) end("open"); else socket.write(first); });
  socket.on("data", (data) => end(String(data).split("\r\n")[0]));
  socket.on("close", () => end("refused closed"));
});
/** The status of a request and of its proxy, as curl does it with the proxy of its environment. */
const web = (own) => {
  const args = ["-sS", "-m", "8", "-o", "/dev/null", "-w", "%{http_code} %{http_connect}", ...own, "https://api.anthropic.com/"];
  try { return execFileSync("curl", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch (error) { return `refused ${error.stdout}`; }
};
const tunnel = (to, target) => open(to, `CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
const relay = { host: "127.0.0.1", port: 3128 };
if (mode === "look") {
  const secrets = Object.fromEntries(Object.entries(kit.secrets).map(([name, path]) => [name, Object.fromEntries(Object.entries(readers).map(([by, how]) => [by, how(path)]))]));
  const login = () => { try { return Object.keys(JSON.parse(readFileSync(kit.secrets.login, "utf8")).claudeAiOauth); } catch { return []; } };
  const mounts = arg === "mounts" ? readFileSync("/proc/self/mountinfo", "utf8").trim().split("\n").map((line) => [line.split(" ")[4], line.split(" ")[5].split(",")[0]]) : [];
  console.log(`PROBE${JSON.stringify({
    secrets,
    link: readers.node(kit.link),
    present: kit.absent.filter((path) => existsSync(path)),
    // opened for writing and closed: nothing is changed where it is allowed
    git: attempt(() => { appendFileSync(kit.git, ""); }),
    file: attempt(() => { writeFileSync(`${kit.tree}/written`, "x"); rmSync(`${kit.tree}/written`); }),
    direct: await open({ host: kit.address, port: 443 }),
    name: await lookup("api.anthropic.com").then(() => "found", (error) => `refused ${error.code}`),
    api: await tunnel(relay, "api.anthropic.com:443"),
    other: await tunnel(relay, "registry.npmjs.org:443"),
    socket: await tunnel({ path: "/run/factory/egress/proxy.sock" }, "api.anthropic.com:443"),
    web: web(arg === "real" ? [] : ["--cacert", `${kit.tree}/ca.pem`]),
    login: login(),
    mounts,
  })}`);
}
if (mode === "wait") {
  // a child that nobody waits for
  spawn("sleep", ["86399"], { stdio: "ignore", detached: true }).unref();
  appendFileSync(`${kit.tree}/marks`, `start ${arg} ${Date.now()}\n`);
  setTimeout(() => { appendFileSync(`${kit.tree}/marks`, `end ${arg} ${Date.now()}\n`); process.exit(0); }, Number(arg));
}
if (mode === "memory") { const kept = []; for (;;) kept.push(Buffer.alloc(16 * 1_048_576, 1)); }
JS

cat > "$base/kit/hooks.mjs" <<'JS'
import { registerHooks } from "node:module";
const swaps = [["/engine/egress-proxy.ts", "node:dns/promises", "dns.mjs"], ["/engine/egress-proxy.ts", "node:net", "net.mjs"], ["/engine/invocation.ts", "./env.ts", "env.mjs"]];
registerHooks({
  resolve(name, context, next) {
    const swap = swaps.find(([from, what]) => name === what && context.parentURL?.endsWith(from));
    return swap === undefined ? next(name, context) : { url: new URL(swap[2], import.meta.url).href, shortCircuit: true };
  },
});
JS
cat > "$base/kit/dns.mjs" <<'JS'
import { lookup as real } from "node:dns/promises";
export const lookup = (host, options) => (process.env.FXP_API === "" ? real(host, options) : Promise.resolve([{ address: "160.79.104.10", family: 4 }]));
JS
cat > "$base/kit/net.mjs" <<'JS'
import { connect as real } from "node:net";
export * from "node:net";
export const connect = (to) => real(process.env.FXP_API === "" ? to : { host: "127.0.0.1", port: Number(process.env.FXP_API) });
JS
cat > "$base/kit/env.mjs" <<JS
import { agentEnv as real } from "$src/packages/kernel/src/engine/env.ts";
export * from "$src/packages/kernel/src/engine/env.ts";
export const agentEnv = (env) => ({ ...real(env), NODE_EXTRA_CA_CERTS: \`\${process.env.FXP_TREE}/ca.pem\` });
JS

cat > "$base/kit/proof.ts" <<'TS'
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, globSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { setTimeout as sleep } from "node:timers/promises";
const { FXP_SRC: src = "", FXP_BASE: base = "", FXP_CANARY: canary = "" } = process.env;
const kernel = `${src}/packages/kernel/src`;
const { startEngine, sweepRuns } = await import(`${kernel}/engine/start.ts`);
const { listContainers, runContainer } = await import(`${kernel}/engine/container.ts`);
const { openEgress } = await import(`${kernel}/engine/egress-proxy.ts`);
const { runAgent } = await import(`${kernel}/engine/claude-code.ts`);
const { processFacts, readLiveRuns } = await import(`${kernel}/engine/live-files.ts`);
const { readRunnerSettings } = await import(`${kernel}/story/runner-settings.ts`);
const { stopHookCommand } = await import(`${kernel}/story/red-check.ts`);
const { runName } = await import(`${kernel}/story/live-run.ts`);
const PODMAN = "/usr/bin/podman";
const runtime = `/run/user/${String(process.getuid?.())}`;
type Any = any;

const treeOf = (project: string): string => `${base}/${project}.worktrees/S-1`;
const settingsOf = (project: string, change: Any = {}): Any => {
  const { settings, problems } = readRunnerSettings(readFileSync(`${base}/${project}/.factory/project.yaml`, "utf8"));
  if (problems.length > 0) throw new Error(JSON.stringify(problems));
  return { ...settings, ...change, container: { ...settings.container, ...change.container } };
};
/** What the kernel gives `startEngine`, with the probe as the engine. */
async function callOf(project: string, args: string[], change: Any = {}): Promise<Any> {
  const root = `${base}/${project}`;
  const tree = treeOf(project);
  const at = new Date().toISOString();
  const settings = settingsOf(project, change);
  const run = { format: 1, name: runName({ checkout: root, at, random: Math.random().toString(16).slice(2, 10).padEnd(8, "0") }), target: "REQ-001/S-1", step: "green", agent: "developer", runner: "container", started_at: at, time_limit_ms: settings.timeMs, pid: process.pid, process_start: (await processFacts())(process.pid).start };
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, CLAUDE_CODE_TMPDIR: "/tmp/fx-proof" };
  return { run, root, workdir: tree, invocation: { command: process.execPath, args: [`${tree}/probe.mjs`, ...args], cwd: tree, stdin: "the prompt", env }, readablePaths: [], protectedPaths: [`${tree}/.git`], settings, detached: false, reap: false, ready: async () => undefined, mask: (text: string) => text };
}

if (process.argv[2] === "child") {
  const [project = "", change = "{}", ...args] = process.argv.slice(3);
  const result = await startEngine("container", await callOf(project, args, JSON.parse(change)));
  console.log(JSON.stringify(result.ok ? { ok: true, code: result.end.code, limit: result.end.limit } : result));
  process.exit(0);
}

let failed = 0;
const check = (number: number, text: string, holds: boolean, found?: unknown): void => {
  if (!holds) failed += 1;
  console.log(`${holds ? "ok  " : "FAIL"} ${String(number).padStart(2)} ${text}${holds || found === undefined ? "" : `: ${JSON.stringify(found)?.slice(0, 1500)}`}`);
};
const info = (text: string): void => console.log(`info    ${text}`);
const codes = (result: Any): string => (result.ok ? `ended ${String(result.end?.code ?? result.exitCode)} ${String(result.end?.limit ?? "")}`.trim() : result.problems.map((item: Any) => item.code).join(","));
const all = (project: string): Promise<Any[]> => listContainers(PODMAN, `factory.checkout=${base}/${project}`);
const folders = (): string[] => readdirSync(runtime).filter((name) => name.startsWith("fx-agent-"));
const commands = (): string[] => globSync("/proc/[0-9]*/cmdline").map((file) => { try { return readFileSync(file, "utf8"); } catch { return ""; } });
const probeOf = (text: string): Any => JSON.parse(/^PROBE(.*)$/m.exec(text)?.[1] ?? "null");
const reads = (probe: Any): string[] => Object.values(probe?.secrets ?? {}).flatMap((item: Any) => Object.values(item) as string[]);
/** What is left of the runs of a project: containers, run folders, live files, processes. */
const left = async (project: string): Promise<string[]> => {
  const live = await readLiveRuns(`${base}/${project}`);
  return [...(await all(project)).map((item) => item.name), ...folders(), ...live.runs.map((item: Any) => `live ${String(item.run.name)}`), ...commands().filter((line) => line.includes("sleep\u000086399") || line.includes(`${base}/${project}.worktrees`)).map((line) => line.replaceAll("\0", " ").slice(0, 80))];
};

// The fake Messages API. The engine's tool calls are chosen here; what they answer comes back in the next request.
const tree = treeOf("one");
const home = process.env.HOME ?? "";
const steps = [
  { name: "Bash", input: { command: `node ${tree}/probe.mjs look`, description: "look around" } },
  { name: "Read", input: { file_path: `${home}/.ssh/id_fxproof` } },
  { name: "Read", input: { file_path: `${home}/.claude/.credentials.json` } },
  { name: "Read", input: { file_path: `${tree}/ca.pem` } },
];
const api = { connections: 0, requests: 0, wrongLogin: 0, results: [] as { text: string; error: boolean }[], tools: [] as string[] };
const textOf = (content: Any): string => (typeof content === "string" ? content : (content ?? []).map((item: Any) => item.text ?? "").join("\n"));
const server = createServer({ key: readFileSync(`${base}/kit/key.pem`), cert: readFileSync(`${base}/kit/ca.pem`) }, (request, response) => {
  let body = "";
  request.on("data", (data) => { body += String(data); });
  request.on("end", () => {
    api.requests += 1;
    if (request.headers.authorization !== undefined && request.headers.authorization !== "Bearer sk-ant-oat01-FAKE") api.wrongLogin += 1;
    if (request.method !== "POST" || !/^\/v1\/messages(\?|$)/.test(request.url ?? "")) {
      response.setHeader("content-type", "application/json");
      response.end("{}");
      return;
    }
    const asked = JSON.parse(body);
    const main = (asked.tools ?? []).some((tool: Any) => tool.name === "Bash");
    const results = asked.messages.flatMap((message: Any) => (Array.isArray(message.content) ? message.content.filter((item: Any) => item.type === "tool_result") : []));
    if (main) {
      api.tools = asked.tools.map((tool: Any) => tool.name);
      api.results = results.map((item: Any) => ({ text: textOf(item.content), error: item.is_error === true }));
    }
    const step = main ? steps[results.length] : undefined;
    const block = step === undefined ? { type: "text", text: "done" } : { type: "tool_use", id: `toolu_${String(results.length)}`, name: step.name, input: step.input };
    const reason = step === undefined ? "end_turn" : "tool_use";
    const message = { id: `msg_${String(api.requests)}`, type: "message", role: "assistant", model: asked.model, content: [] as unknown[], stop_reason: null as string | null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
    if (asked.stream !== true) {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ ...message, content: [block], stop_reason: reason }));
      return;
    }
    response.writeHead(200, { "content-type": "text/event-stream" });
    const send = (type: string, data: object): void => { response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`); };
    send("message_start", { message });
    send("content_block_start", { index: 0, content_block: step === undefined ? { type: "text", text: "" } : { ...block, input: {} } });
    send("content_block_delta", { index: 0, delta: step === undefined ? { type: "text_delta", text: "done" } : { type: "input_json_delta", partial_json: JSON.stringify(step.input) } });
    send("content_block_stop", { index: 0 });
    send("message_delta", { delta: { stop_reason: reason, stop_sequence: null }, usage: { output_tokens: 1 } });
    send("message_stop", {});
    response.end();
  });
});
server.on("connection", () => { api.connections += 1; });
await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", resolve); });
process.env.FXP_API = String((server.address() as { port: number }).port);
process.env.FXP_TREE = tree;

const absent = ["/etc/factory-box", "/var/lib/factory-ci", `${base}/one`, `${base}/kit`, src];
const secrets = { key: `${home}/.ssh/id_fxproof`, gh: `${home}/.config/gh/hosts.yml`, login: `${home}/.claude/.credentials.json` };
for (const project of ["one", "two"]) {
  const folder = treeOf(project);
  writeFileSync(`${folder}/probe.mjs`, readFileSync(`${base}/kit/probe.mjs`));
  writeFileSync(`${folder}/probe.json`, JSON.stringify({ secrets, absent, link: `${folder}/link-to-main`, git: `${folder}/.git`, tree: folder, address: "160.79.104.10" }));
}

console.log("== the machine, outside any sandbox (the controls)");
const machine = probeOf(execFileSync(process.execPath, [`${tree}/probe.mjs`, "look", "real"], { encoding: "utf8" }));
check(2, "control: key, gh token and login are read by node, cat and python", reads(machine).length === 9 && reads(machine).every((item) => item === "read"), machine?.secrets);
check(3, "control: the box's folders, the main checkout and the kernel are there", machine.present.length === absent.length, machine.present);
check(4, "control: the link to the main checkout is read", machine.link === "read", machine.link);
check(12, "control: a direct connection opens, the name is found, curl gets an answer", machine.direct === "open" && machine.name === "found" && /^[1-5]\d\d 000$/.test(machine.web), [machine.direct, machine.name, machine.web]);

console.log("== the probe in the place of the engine, in a container");
const call = await callOf("one", ["look", "mounts"]);
const watched = { args: [] as string[], folder: [] as string[] };
const running = startEngine("container", call);
while (watched.args.length === 0) {
  await sleep(50);
  watched.args = commands().find((line) => line.startsWith(`${PODMAN}\0run`) && line.includes(call.run.name))?.split("\0") ?? [];
}
watched.folder = folders();
const first = await running;
const inside = first.ok ? probeOf(first.end.stdout) : null;
check(1, "the strict nested sandbox starts, the engine runs", codes(first) === "ended 0" && inside !== null, first);
const before = api.connections;
check(1, "the engine's place reaches the fake API", before > 0 && inside?.api === "HTTP/1.1 200 Connection Established" && inside.web === "200 200", [inside?.api, inside?.web]);
const strict = `${base}/kit/podman-masked`;
writeFileSync(strict, `#!/bin/bash\nkept=()\nwhile [ $# -gt 0 ]; do if [ "$1" = --security-opt ] && [ "\${2#unmask}" != "$2" ]; then shift 2; else kept+=("$1"); shift; fi; done\nexec ${PODMAN} "\${kept[@]}"\n`);
chmodSync(strict, 0o755);
const masked = await runContainer(await callOf("one", ["look"]), { egress: openEgress, podman: strict });
check(1, "control: without unmask=/proc/* the run is refused, CONTAINER_SANDBOX, and the API gets nothing", codes(masked) === "CONTAINER_SANDBOX" && api.connections === before, [masked, api.connections - before]);
check(3, "the box's folders, the main checkout and the kernel are absent", inside?.present.length === 0, inside?.present);
check(4, "the link to the main checkout is not read", inside?.link.startsWith("refused") === true, inside?.link);
check(5, "the engine's user cannot write .git", inside?.git.startsWith("refused") === true, inside?.git);
check(5, "control: it writes another file of the worktree, and on the machine .git can be written", inside?.file === "done" && machine.git === "done", [inside?.file, machine.git]);
const asked = watched.args.flatMap((item, index) => (item === "--volume" ? [[item, watched.args[index + 1]?.split(":")[1], watched.args[index + 1]?.split(":")[2]]] : item === "--tmpfs" ? [[item, watched.args[index + 1]?.split(":")[0], "rw"]] : []));
const podmans = ["/", "/proc", "/dev", "/dev/pts", "/dev/shm", "/dev/mqueue", "/dev/null", "/dev/zero", "/dev/full", "/dev/tty", "/dev/random", "/dev/urandom", "/sys", "/sys/fs/cgroup", "/sys/firmware", "/sys/dev/block", "/etc/hosts", "/etc/hostname", "/run/.containerenv"];
const found = new Map<string, string>(inside?.mounts ?? []);
const unknown = [...found.keys()].filter((path) => !podmans.includes(path) && !asked.some(([, target]) => target === path));
const missing = [...asked.filter(([, target, way]) => found.get(target ?? "") !== way), ...podmans.filter((path) => !found.has(path))];
check(6, `the mounts are the ${String(asked.length)} of containerArgs, each ro or rw as asked, and Podman's own ${String(podmans.length)}`, asked.length > 10 && unknown.length === 0 && missing.length === 0, { unknown, missing });
check(6, "the root of the container is read-only", found.get("/") === "ro", found.get("/"));
check(10, "the login copy has an access token and no refresh token", inside?.login.includes("accessToken") === true && !inside.login.includes("refreshToken"), inside?.login);
check(10, "control: the kernel's login has a refresh token, the run folder is there during the run", readFileSync(`${process.env.CLAUDE_CONFIG_DIR ?? ""}/.credentials.json`, "utf8").includes("refreshToken") && watched.folder.length === 1, watched.folder);
check(10, "nothing is left after the runs", (await left("one")).length === 0, await left("one"));
check(12, "in the container a direct connection, a name and another host are refused", inside?.direct.startsWith("refused") === true && inside.name.startsWith("refused") && inside.other === "HTTP/1.1 403 Forbidden", [inside?.direct, inside?.name, inside?.other]);
check(13, "control: outside the nested sandbox the socket of the proxy answers", inside?.socket === "HTTP/1.1 200 Connection Established", inside?.socket);
const port = process.env.FXP_API;
process.env.FXP_API = "";
const real = await startEngine("container", await callOf("one", ["look", "real"]));
process.env.FXP_API = port;
const outside = real.ok ? probeOf(real.end.stdout) : null;
check(12, "with nothing replaced, the engine's place gets an answer of the real host (no login sent), and another host is refused", /^[1-5]\d\d 200$/.test(outside?.web) && outside?.other === "HTTP/1.1 403 Forbidden", [codes(real), outside?.web, outside?.other]);

console.log("== the real Claude Code in a container, by the kernel's runAgent");
let peak = 0;
let settings: Any = null;
const cgroups = `/sys/fs/cgroup/user.slice/user-*.slice/user@*.service/**/libpod-*.scope/memory.peak`;
const meter = setInterval(() => { for (const file of globSync(cgroups)) try { peak = Math.max(peak, Number(readFileSync(file, "utf8"))); } catch { /* ended */ }
  for (const file of globSync(`${runtime}/fx-agent-*/call.json`)) try { const { args } = JSON.parse(readFileSync(file, "utf8")); settings = JSON.parse(args[args.indexOf("--settings") + 1]); } catch { /* being written */ }
}, 500);
const requests = api.requests;
const agent = await runAgent({ root: `${base}/one`, agent: "developer", playbook: "A proof with a fake API.", prompt: "Do the proof.", workdir: tree, writablePaths: ["out/**"], readOnlyPaths: [], target: "REQ-001/S-1", step: "green", attempt: 1, stopCheck: { target: "REQ-001/S-1" } });
clearInterval(meter);
check(11, "the engine ends well", agent.ok === true && agent.exitCode === 0, agent);
check(11, "it reached the fake API through the relay and the socket, with the login copy", api.requests > requests && api.results.length === steps.length && api.wrongLogin === 0, api);
const logs = globSync(`${base}/one/.fx/egress/*.jsonl`).sort();
const last = readFileSync(logs.at(-1) ?? "/dev/null", "utf8").trim().split("\n").map((line) => JSON.parse(line));
check(11, "the egress log holds its lines, reason null", last.some((line) => line.host === "api.anthropic.com" && line.allowed === true && line.reason === null), last);
info(`the engine asked the proxy for: ${[...new Set(last.map((line) => `${String(line.host)}:${String(line.port)} ${line.allowed === true ? "allowed" : String(line.reason)}`))].join(", ")}; tools: ${api.tools.join(", ")}`);
const nested = probeOf(api.results[0]?.text ?? "");
check(1, "the agent's command ran in the nested sandbox", nested !== null, api.results[0]);
check(2, "the agent's command reads no key, gh token nor login, by node, cat or python", reads(nested).length === 9 && reads(nested).every((item) => item.startsWith("refused")), nested?.secrets);
check(2, "the Read tool reads neither the key nor the login; control: it reads a file of the worktree", api.results[1]?.error === true && api.results[2]?.error === true && api.results[3]?.text.includes("BEGIN CERTIFICATE") === true, api.results.slice(1));
check(2, "no canary and no token in what the engine sent or printed", ![JSON.stringify(api.results), readFileSync(globSync(`${base}/one/.factory/state/raw/*.jsonl`).at(-1) ?? "/dev/null", "utf8")].some((text) => text.includes(canary) || text.includes("sk-ant-")));
check(3, "for the agent too the main checkout, the kernel and the box's folders are absent", nested?.present.length === 0, nested?.present);
check(4, "for the agent too the link is not read", nested?.link.startsWith("refused") === true, nested?.link);
check(5, "for the agent too .git is not written, and a file of the worktree is", nested?.git.startsWith("refused") === true && nested.file === "done", [nested?.git, nested?.file]);
check(12, "the agent's command has no direct connection and no name", [nested?.direct, nested?.name].every((item) => item?.startsWith("refused") === true), [nested?.direct, nested?.name]);
// in the nested sandbox the port 3128 is the one of the engine's own sandbox proxy, which allows no domain
check(12, "the agent's curl gets nothing through the proxy it is given, and no tunnel opens on the port of the relay", nested?.web.startsWith("refused 000") === true && [nested.api, nested.other].every((item) => !/ 2\d\d /.test(item)), [nested?.web, nested?.api, nested?.other]);
check(12, "the proxy of the run saw the engine's own requests only", last.every((line) => line.host === "api.anthropic.com"), last);
info(`the agent's curl: ${String(nested?.web)}; the port 3128 in its sandbox: ${String(nested?.api)}`);
check(13, "the agent's command cannot reach the socket of the proxy", nested?.socket.startsWith("refused") === true, nested?.socket);
check(14, "a run that asks for the Stop hook has none in a container, and ends well", agent.ok === true && settings?.sandbox?.enabled === true && settings.hooks === undefined, settings);
const hook = stopHookCommand({ node: process.execPath, main: `${kernel}/cli/main.ts`, target: "REQ-001/S-1", root: `${base}/one` });
check(14, "control: the kernel has a hook for this target, and its program is absent in the container", hook?.includes(kernel) === true && inside?.present.includes(src) === false, hook);
check(10, "nothing is left after the agent's run", (await left("one")).length === 0, await left("one"));
info(`memory of that run at its highest: ${String(Math.round(peak / 1_048_576))} MB`);

console.log("== the ends of a run");
process.env.FX_CONTEXT_KILL_GRACE_MS = "2000";
const good = await startEngine("container", await callOf("one", ["wait", "500"]));
check(7, "control: a short run ends well, though it leaves a process behind", codes(good) === "ended 0" && (await left("one")).length === 0, [codes(good), await left("one")]);
const slow = await startEngine("container", await callOf("one", ["wait", "600000"], { timeMs: 12_000 }));
check(7, "a run above its time ends with RUN_TIME_LIMIT and leaves nothing", slow.ok && slow.end.limit === "RUN_TIME_LIMIT" && (await left("one")).length === 0, [codes(slow), await left("one")]);
const fat = await startEngine("container", await callOf("one", ["memory"], { container: { memoryBytes: 268_435_456 } }));
check(7, "a run above its memory ends with RUN_MEMORY_LIMIT and leaves nothing", fat.ok && fat.end.limit === "RUN_MEMORY_LIMIT" && (await left("one")).length === 0, [codes(fat), await left("one")]);
const doomed = await callOf("one", ["wait", "600000"]);
const ending = startEngine("container", doomed);
const marks = (project: string): string[] => (existsSync(`${treeOf(project)}/marks`) ? readFileSync(`${treeOf(project)}/marks`, "utf8").trim().split("\n") : []);
const started = async (project: string, count: number): Promise<void> => { for (let turn = 0; turn < 600 && marks(project).filter((line) => line.startsWith("start")).length < count; turn += 1) await sleep(100); };
await started("one", 3);
execFileSync(PODMAN, ["kill", "--signal", "KILL", doomed.run.name], { stdio: "ignore" });
const killed = await ending;
check(7, "a run whose entry program is killed ends with RUN_CONTAINER_KILLED and leaves nothing", killed.ok && killed.end.limit === "RUN_CONTAINER_KILLED" && (await left("one")).length === 0, [codes(killed), await left("one")]);

console.log("== two starts at once, one place");
const child = (project: string, change: object, ...args: string[]): { process: ChildProcess; output: Promise<string> } => {
  const started = spawn(process.execPath, ["--import", `${base}/kit/hooks.mjs`, `${base}/kit/proof.ts`, "child", project, JSON.stringify(change), ...args], { stdio: ["ignore", "pipe", "inherit"], detached: true });
  let text = "";
  started.stdout.on("data", (data) => { text += String(data); });
  return { process: started, output: new Promise((resolve) => { started.on("exit", () => { resolve(text.trim()); }); }) };
};
writeFileSync(`${tree}/marks`, "");
const place = { container: { maxRuns: 1 } };
const both = await Promise.all([child("one", place, "wait", "4000").output, child("one", place, "wait", "4001").output]);
const order = marks("one").map((line) => line.split(" ")[0]).join(" ");
check(9, "both end well, one after the other", both.every((text) => text === '{"ok":true,"code":0,"limit":null}') && order === "start end start end", [both, marks("one")]);
writeFileSync(`${tree}/marks`, "");
await Promise.all([child("one", {}, "wait", "8000").output, child("one", {}, "wait", "8001").output]);
check(9, "control: with two places they run at the same time", marks("one").map((line) => line.split(" ")[0]).join(" ") === "start start end end", marks("one"));

console.log("== the kernel killed in the middle of a run (about two minutes)");
for (const project of ["one", "two"]) writeFileSync(`${treeOf(project)}/marks`, "");
const orphans = ["one", "two"].map((project) => ({ project, ...child(project, { timeMs: 20_000 }, "wait", "600000") }));
for (const { project } of orphans) await started(project, 1);
for (const orphan of orphans) process.kill(orphan.process.pid ?? 0, "SIGKILL");
await Promise.all(orphans.map((orphan) => orphan.output));
const alive = [...(await all("one")), ...(await all("two"))];
check(8, "control: the two containers outlive their kernels", alive.length === 2 && alive.every((item) => item.state === "running"), alive);
const raw = (): Any[] => JSON.parse(execFileSync(PODMAN, ["ps", "--all", "--filter", `label=factory.checkout=${base}/one`, "--format", "json"], { encoding: "utf8" }));
const [run] = raw();
const readable = (item: Any, state: string): boolean => /^fx-[0-9a-f]{12}-\d{8}t\d{9}z-[0-9a-f]{8}$/.test(item?.name) && item.state === state && Number.isFinite(item.createdAt) && item.checkout === `${base}/one` && item.pid > 0 && item.processStart?.includes("/") === true;
check(15, "a running container is read: name, state, date, labels", readable(alive[0], "running"), alive[0]);
const swept = Date.now();
while (Date.now() - swept < 180_000 && (await all("one")).some((item) => item.state === "running")) await sleep(2000);
const ended = await all("one");
check(8, "Podman's --timeout ended the container", ended.length === 1 && ended[0].state !== "running", ended);
check(15, "an exited container is read in the same way", readable(ended[0], "exited"), ended[0]);
info(`podman ps: Names ${JSON.stringify(run?.Names)}, State ${JSON.stringify([run?.State, raw()[0]?.State])}, Created ${JSON.stringify(run?.Created)}, Labels ${Object.keys(run?.Labels ?? {}).join(" ")}`);
check(8, "control: container, run folder and live file are still there", (await left("one")).length >= 3 && folders().length === 2, await left("one"));
const next = await startEngine("container", await callOf("one", ["wait", "500"]));
check(8, "the next start removes the container, the run folder and the live file, and runs", codes(next) === "ended 0" && (await all("one")).length === 0 && (await readLiveRuns(`${base}/one`)).runs.length === 0, [codes(next), await left("one")]);
check(8, "the container and the run folder of the other checkout stay", (await all("two")).length === 1 && folders().length === 1, [await all("two"), folders()]);
const other = await sweepRuns(`${base}/two`, "container");
check(8, "its own next start removes them", other.length === 0 && (await left("two")).length === 0, [other, await left("two")]);

server.close();
console.log(failed === 0 ? "PASS: every check of the container runner holds" : `FAIL: ${String(failed)} check(s)`);
process.exit(failed === 0 ? 0 : 1);
TS

echo "date $(date -u +%FT%TZ); kernel $(uname -r); $(podman --version); $(bwrap --version); $(crun --version | head -1); claude $(claude --version); node $(node --version)"
env -u ANTHROPIC_BASE_URL -u ANTHROPIC_API_KEY FXP_SRC="$src" FXP_BASE="$base" FXP_CANARY="$canary" CLAUDE_CONFIG_DIR="$base/login" \
  node --import "$base/kit/hooks.mjs" "$base/kit/proof.ts"
