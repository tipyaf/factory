/**
 * The program behind `fakePodman`: `<state folder> <podman arguments>`. It answers as Podman 4.9.3 does for the calls a
 * kernel can need (`run`, `ps`, `inspect`, `exists`, `stop`, `kill`, `rm`); any other call or option ends with code 125.
 */
import { appendFileSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { FakeContainer, PodmanEvent, PodmanPlan } from "./fake-podman.ts";

const VALUE_OPTIONS = new Set(["--filter", "-f", "--format", "--sort", "--time", "-t", "--signal", "-s", "--type"]);
const FLAGS = new Set(["--all", "-a", "--force", "--ignore", "-i", "--no-trunc", "--noheading", "--quiet", "-q", "--volumes", "-v"]);

const dir = process.argv[2] ?? "";
const given = process.argv.slice(3);
const args = given[0] === "container" ? given.slice(1) : given;
const list = join(dir, "containers");
const plan = JSON.parse(readFileSync(join(dir, "plan.json"), "utf8")) as PodmanPlan;

function fail(message: string, code = 125): never {
  process.stderr.write(`Error: ${message}\n`);
  process.exit(code);
}

function print(text: string): void {
  process.stdout.write(`${text}\n`);
}

function containers(): FakeContainer[] {
  return readdirSync(list)
    .filter((name) => name.endsWith(".json"))
    .map((name) => JSON.parse(readFileSync(join(list, name), "utf8")) as FakeContainer);
}

function save(container: FakeContainer): void {
  const temporary = join(list, `${container.name}.tmp`);
  writeFileSync(temporary, JSON.stringify(container));
  renameSync(temporary, join(list, `${container.name}.json`));
}

function up(pid: number | null): boolean {
  if (pid === null) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Ends the process that plays a container, and waits until it is gone. */
async function end(container: FakeContainer, signal: NodeJS.Signals): Promise<void> {
  if (container.pid === null) return;
  if (up(container.pid)) process.kill(container.pid, signal);
  for (let turn = 0; turn < 250 && up(container.pid); turn += 1) await sleep(20);
}

interface Parsed {
  readonly names: readonly string[];
  readonly flags: ReadonlySet<string>;
  readonly values: (...options: readonly string[]) => string[];
}

function parse(rest: readonly string[]): Parsed {
  const names: string[] = [];
  const flags = new Set<string>();
  const values: (readonly [string, string])[] = [];
  for (let index = 0; index < rest.length; index += 1) {
    const item = rest[index] ?? "";
    const equal = item.indexOf("=");
    const option = item.startsWith("--") && equal > 0 ? item.slice(0, equal) : item;
    if (!item.startsWith("-")) names.push(item);
    else if (VALUE_OPTIONS.has(option)) {
      if (option === item) index += 1;
      values.push([option, option === item ? (rest[index] ?? "") : item.slice(equal + 1)]);
    } else if (!FLAGS.has(option)) fail(`unknown flag: ${option}`);
    else if (item !== `${option}=false`) flags.add(option);
  }
  return { names, flags, values: (...options) => values.filter(([option]) => options.includes(option)).map(([, value]) => value) };
}

function matches(container: FakeContainer, filter: string): boolean {
  const [kind = "", key = "", ...value] = filter.split("=");
  if (kind === "label") return value.length === 0 ? Object.hasOwn(container.labels, key) : container.labels[key] === value.join("=");
  if (kind === "name") return new RegExp(key).test(container.name);
  if (kind === "status") return container.state === key;
  return fail(`invalid filter ${filter}`);
}

/** The value of a Go template's expression, for the few forms this fake knows. */
function evaluate(view: Readonly<Record<string, unknown>>, expression: string): string {
  const label = /^(?:\.Label|index \.(?:Config\.)?Labels) "([^"]+)"$/.exec(expression);
  if (label !== null) return (view["Labels"] as Record<string, string>)[label[1] ?? ""] ?? "";
  const asJson = expression.startsWith("json ");
  const path = (asJson ? expression.slice(5) : expression).trim();
  let value: unknown = view;
  for (const key of path.split(".").filter((part) => part !== "")) {
    if (typeof value !== "object" || value === null || !Object.hasOwn(value, key)) return fail(`template: can't evaluate field ${key}`);
    value = (value as Record<string, unknown>)[key];
  }
  return !asJson && typeof value === "string" ? value : JSON.stringify(value);
}

function render(view: Readonly<Record<string, unknown>>, template: string): string {
  return template.replaceAll("\\t", "\t").replace(/\{\{\s*(.*?)\s*\}\}/g, (_, expression: string) => evaluate(view, expression));
}

/** An entry of `podman ps --format json`: the creation time is in whole seconds. */
function listed(container: FakeContainer): Record<string, unknown> {
  const created = Math.floor(container.created / 1000);
  return { Id: container.name.replace(/\W/g, ""), Names: [container.name], State: container.state, Status: container.state, Created: created, CreatedAt: "1 second ago", Exited: container.state === "exited", ExitCode: container.exitCode, Labels: container.labels, Pid: container.pid ?? 0 };
}

function inspected(container: FakeContainer): Record<string, unknown> {
  const running = container.state === "running";
  const state = { Status: container.state, Running: running, OOMKilled: false, ExitCode: container.exitCode, Pid: container.pid ?? 0 };
  return { Id: container.name.replace(/\W/g, ""), Name: container.name, Created: new Date(container.created).toISOString(), State: state, Config: { Labels: container.labels } };
}

function ps(parsed: Parsed): void {
  if (plan.list !== undefined) {
    process.stdout.write(plan.list.output);
    process.exitCode = plan.list.code;
    return;
  }
  const found = containers()
    .filter((item) => parsed.flags.has("--all") || parsed.flags.has("-a") || item.state === "running")
    .filter((item) => parsed.values("--filter", "-f").every((filter) => matches(item, filter)));
  const format = parsed.values("--format")[0];
  if (format === "json") print(JSON.stringify(found.map(listed)));
  else if (format !== undefined) for (const item of found) print(render({ ...listed(item), ID: listed(item)["Id"], Names: item.name, CreatedAt: new Date(item.created).toISOString() }, format));
  else if (parsed.flags.has("--quiet") || parsed.flags.has("-q")) for (const item of found) print(String(listed(item)["Id"]));
  else fail("this fake prints a list only with --format or --quiet");
}

function named(name: string): FakeContainer | undefined {
  return containers().find((item) => item.name === name);
}

function inspect(parsed: Parsed): void {
  const found = parsed.names.map((name) => named(name) ?? fail(`no such container ${name}`));
  const format = parsed.values("--format", "-f")[0];
  if (format === undefined || format === "json") print(JSON.stringify(found.map(inspected)));
  else for (const item of found) print(render({ ...inspected(item), Labels: item.labels }, format));
}

async function stop(parsed: Parsed, signal: NodeJS.Signals): Promise<void> {
  for (const name of parsed.names) {
    const container = named(name);
    if (container === undefined) {
      if (parsed.flags.has("--ignore") || parsed.flags.has("-i")) continue;
      fail(`no container with name or ID "${name}" found: no such container`);
    }
    await end(container, signal);
    if (container.state === "running") save({ ...container, state: "exited", exitCode: signal === "SIGKILL" ? 137 : 143 });
    print(name);
  }
}

async function remove(parsed: Parsed): Promise<void> {
  const force = parsed.flags.has("--force") || parsed.values("-f").length > 0;
  for (const name of parsed.names) {
    const container = named(name);
    if (container !== undefined) {
      if (!force && container.state === "running") fail(`cannot remove container ${name} as it is running`, 2);
      await end(container, "SIGKILL");
      if (plan.stuck) save({ ...container, state: "exited" });
      else rmSync(join(list, `${name}.json`), { force: true });
      for (const other of containers()) if (other.leaves === true) rmSync(join(list, `${other.name}.json`), { force: true });
    }
    print(name);
  }
}

/** The values of an option of `podman run`. */
function runValues(option: string): string[] {
  return args.flatMap((item, index) => (args[index - 1] === option ? [item] : []));
}

/** The source of the read-only mount whose target ends with `suffix`. */
function mounted(suffix: string): string {
  const volume = runValues("--volume").find((item) => item.endsWith(`${suffix}:ro`)) ?? fail(`no mount for ${suffix}`);
  return volume.split(":")[0] ?? "";
}

function modeOf(path: string): number {
  return statSync(path).mode & 0o777;
}

function note(): void {
  const event: PodmanEvent = {
    event: "podman",
    args,
    env: Object.fromEntries(Object.entries(process.env).flatMap(([key, value]) => (value === undefined ? [] : [[key, value]]))),
    runFolders: existsSync(plan.runtimeFolder) ? readdirSync(plan.runtimeFolder).sort() : [],
    clients: containers().filter((item) => up(item.pid)).map((item) => item.name),
  };
  let found = {};
  if (args[0] === "run") {
    const [login, call] = [mounted("/.claude/.credentials.json"), mounted("/run/factory/call.json")];
    found = { found: { login: readFileSync(login, "utf8"), loginMode: modeOf(login), folderMode: modeOf(dirname(login)), call: readFileSync(call, "utf8"), callMode: modeOf(call) } };
  }
  appendFileSync(join(dir, "log.jsonl"), `${JSON.stringify({ ...event, ...found })}\n`);
}

/** The text under the key `nonce` of `call.json`, at any depth. */
function nonceOf(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  for (const [key, item] of Object.entries(value)) {
    const nonce = key === "nonce" && typeof item === "string" ? item : nonceOf(item);
    if (nonce !== undefined) return nonce;
  }
  return undefined;
}

/** Plays `podman run` with the entry program inside: the report, the whole prompt, then the end of the engine. */
function run(): void {
  const [name = ""] = runValues("--name");
  const index = readdirSync(dir).filter((item) => item.startsWith("stdin-")).length;
  const play = plan.plays[Math.min(index, plan.plays.length - 1)] ?? {};
  const input = join(dir, `stdin-${String(index)}`);
  writeFileSync(input, "");
  if (named(name) !== undefined) fail(`the container name "${name}" is already in use`);
  const labels = Object.fromEntries(runValues("--label").map((item) => [item.slice(0, item.indexOf("=")), item.slice(item.indexOf("=") + 1)]));
  const container: FakeContainer = { name, state: "running", created: Date.now(), labels, pid: process.pid, exitCode: 0 };
  if (play.rival !== undefined) save(play.rival);
  save(play.killed === true ? { ...container, state: "exited", exitCode: 137 } : container);

  const nonce = nonceOf(JSON.parse(readFileSync(mounted("/run/factory/call.json"), "utf8"))) ?? fail("call.json has no key `nonce`");
  const cpu = `${String(Math.round(Number(runValues("--cpus")[0]) * 100_000))} 100000`;
  const sandbox = play.probeFails === true ? { code: 1, output: "bwrap: Can't mount proc on /proc: Operation not permitted" } : { code: 0, output: nonce };
  const limits = { memory: runValues("--memory")[0], pids: runValues("--pids-limit")[0], cpu };
  print(JSON.stringify({ factory: "container-check", sandbox, limits, uid: Number(runValues("--user")[0]?.split(":")[0]) }));

  if (play.killed === true) {
    process.exitCode = 137;
    return;
  }
  let bytes = 0;
  process.stdin.on("data", (chunk: Buffer) => {
    bytes += chunk.length;
    appendFileSync(input, chunk);
  });
  process.stdin.on("end", () => {
    const code = bytes === 0 ? 97 : (play.exit ?? 0);
    if (bytes > 0) print('{"type":"engine-line"}');
    save({ ...container, state: "exited", exitCode: code });
    process.exitCode = code;
  });
}

note();
const [command = "", ...rest] = args;
if (command === "run") run();
else if (command === "exists") process.exitCode = named(rest.at(-1) ?? "") === undefined ? 1 : 0;
else if (command === "ps" || command === "ls" || command === "list") ps(parse(rest));
else if (command === "inspect") inspect(parse(rest));
else if (command === "stop") await stop(parse(rest), "SIGTERM");
else if (command === "kill") await stop(parse(rest), "SIGKILL");
else if (command === "rm") await remove(parse(rest.map((item) => (item === "-f" ? "--force" : item))));
else fail(`unrecognized command \`podman ${command}\``);
