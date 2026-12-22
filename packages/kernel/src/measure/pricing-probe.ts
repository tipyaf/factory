/** The decisions of the probe of a new model by `scripts/pricing-check.ts` (REQ-052 S-2). Pure. */

export interface BinaryRun {
  /** The exit code; null when the run did not end with one. */
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
}

export const PROBE_PROMPT = "Reply with the single word ok.";

export function probeArgs(model: string): string[] {
  return ["-p", "--model", model, "--setting-sources", "", "--strict-mcp-config", "--tools", ""];
}

/** The whole environment of the binary, built from nothing: only the caller's `PATH` comes from outside. */
export function probeEnv(path: string | undefined, home: string, configDir: string, baseUrl: string): Record<string, string> {
  return {
    ...(path === undefined ? {} : { PATH: path }),
    HOME: home,
    CLAUDE_CONFIG_DIR: configDir,
    ANTHROPIC_BASE_URL: baseUrl,
    ANTHROPIC_API_KEY: "dummy-key",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  };
}

function failure(run: BinaryRun): string | undefined {
  if (run.timedOut) return "the binary did not answer in time";
  if (run.code === null) return "the binary could not be run";
  return run.code === 0 ? undefined : `the binary exited with code ${String(run.code)}`;
}

/** Why the binary cannot be probed, from its `--version` run; undefined when it is the pinned one. */
export function versionRefusal(run: BinaryRun, pin: string): string | undefined {
  const failed = failure(run);
  if (failed !== undefined) return failed;
  const version = /^\d+\.\d+\.\d+[\w.-]*/.exec(run.stdout.trim())?.[0] ?? "unknown";
  return version === pin ? undefined : `the binary is version ${version}, the pinned one is ${pin}`;
}

export function probeVerdict(run: BinaryRun): string {
  if (!run.timedOut && run.stderr.includes("[claude-code:unrecognized_model]")) return "does not know";
  const failed = failure(run);
  return failed === undefined ? "knows" : `not checked: ${failed}`;
}

export interface Reply {
  readonly type: string;
  readonly body: string;
}

/** The smallest answer of a Messages server, as events when the request asks for a stream. */
export function messagesReply(model: string, stream: boolean): Reply {
  const usage = { input_tokens: 1, output_tokens: 1 };
  const message = { id: "msg_probe", type: "message", role: "assistant", model, stop_reason: "end_turn", stop_sequence: null, usage };
  const content = { type: "text", text: "ok" };
  if (!stream) return { type: "application/json", body: JSON.stringify({ ...message, content: [content] }) };
  const events = [
    { type: "message_start", message: { ...message, content: [], stop_reason: null } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: content.text } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage },
    { type: "message_stop" },
  ];
  return { type: "text/event-stream", body: events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("") };
}
