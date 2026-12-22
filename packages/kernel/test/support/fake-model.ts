import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** One tool call the fake model makes, in order. */
export interface ScriptedToolCall {
  readonly id: string;
  readonly name: string;
  readonly input: Readonly<Record<string, unknown>>;
}

/** The `tool_result` Claude Code sent back for one tool call. */
export interface ToolResult {
  readonly isError: boolean;
  readonly text: string;
}

/** What the fake model saw of one request to its messages endpoint. */
export interface RecordedRequest {
  /** True when the request carries tools: a conversation request, not an auxiliary one (title, summary). */
  readonly conversation: boolean;
  /** The text of every `user` message, tool results left out, in order. */
  readonly userTexts: readonly string[];
}

export interface FakeModel {
  /** The value of `ANTHROPIC_BASE_URL`. */
  readonly url: string;
  /** Every request of the run, in order (`count_tokens` calls left out). */
  readonly requests: readonly RecordedRequest[];
  /** The recorded tool results, by tool call ID. */
  readonly results: ReadonlyMap<string, ToolResult>;
  close(): Promise<void>;
}

interface Block {
  readonly type?: string;
  readonly id?: string;
  readonly tool_use_id?: string;
  readonly is_error?: boolean;
  readonly text?: string;
  readonly content?: string | readonly Block[];
}

interface Message {
  readonly role?: string;
  readonly content?: string | readonly Block[];
}

interface Request {
  readonly stream?: boolean;
  readonly tools?: readonly unknown[];
  readonly messages?: readonly Message[];
}

function blocks(content: string | readonly Block[] | undefined): readonly Block[] {
  return typeof content === "string" || content === undefined ? [] : content;
}

function textOf(content: string | readonly Block[] | undefined): string {
  if (typeof content === "string") return content;
  return blocks(content)
    .map((block) => block.text ?? textOf(block.content))
    .join("\n");
}

function event(response: ServerResponse, data: Readonly<Record<string, unknown>>): void {
  response.write(`event: ${String(data["type"])}\ndata: ${JSON.stringify(data)}\n\n`);
}

export interface FakeModelOptions {
  /** The input tokens every answer reports in its usage (default 1). */
  readonly inputTokens?: number;
}

function usageOf(options: FakeModelOptions): Readonly<Record<string, number>> {
  return { input_tokens: options.inputTokens ?? 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
}

function answer(response: ServerResponse, stream: boolean, call: ScriptedToolCall | undefined, options: FakeModelOptions): void {
  const content = call === undefined ? [{ type: "text", text: "Done." }] : [{ type: "tool_use", id: call.id, name: call.name, input: call.input }];
  const stopReason = call === undefined ? "end_turn" : "tool_use";
  const message = { id: `msg_${String(Date.now())}`, type: "message", role: "assistant", model: "claude-fake-model", stop_sequence: null, usage: usageOf(options) };
  if (!stream) {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ...message, content, stop_reason: stopReason }));
    return;
  }
  response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  event(response, { type: "message_start", message: { ...message, content: [], stop_reason: null } });
  if (call === undefined) {
    event(response, { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
    event(response, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Done." } });
  } else {
    event(response, { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: call.id, name: call.name, input: {} } });
    event(response, { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(call.input) } });
  }
  event(response, { type: "content_block_stop", index: 0 });
  event(response, { type: "message_delta", delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 1 } });
  event(response, { type: "message_stop" });
  response.end();
}

async function body(request: IncomingMessage): Promise<string> {
  let text = "";
  for await (const chunk of request) text += String(chunk);
  return text;
}

/**
 * A local server that speaks the Messages API: each request that carries tools gets the next scripted tool call (the
 * number of tool calls already in its messages), other requests and the requests after the script a short text with
 * `end_turn`. Every `tool_result` of a request is recorded. No model is called. Every answer reports the usage of
 * `options`.
 */
export async function startFakeModel(script: readonly ScriptedToolCall[], options: FakeModelOptions = {}): Promise<FakeModel> {
  const results = new Map<string, ToolResult>();
  const requests: RecordedRequest[] = [];
  const server: Server = createServer((request, response) => {
    void body(request).then((text) => {
      if ((request.url ?? "").includes("count_tokens")) {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ input_tokens: 1 }));
        return;
      }
      const parsed = (text === "" ? {} : JSON.parse(text)) as Request;
      const messages = parsed.messages ?? [];
      let made = 0;
      for (const message of messages) {
        for (const block of blocks(message.content)) {
          if (message.role === "assistant" && block.type === "tool_use") made += 1;
          if (block.type === "tool_result" && block.tool_use_id !== undefined) {
            results.set(block.tool_use_id, { isError: block.is_error === true, text: textOf(block.content) });
          }
        }
      }
      const withTools = (parsed.tools ?? []).length > 0;
      const userTexts = messages.filter((message) => message.role === "user").flatMap((message) => (typeof message.content === "string" ? [message.content] : blocks(message.content).filter((block) => block.type === "text").map((block) => block.text ?? "")));
      requests.push({ conversation: withTools, userTexts });
      answer(response, parsed.stream === true, withTools ? script[made] : undefined, options);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(port)}`,
    results,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}
