export type ScenarioName = "toolCall" | "streaming" | "structuredOutput";

export type ScenarioResult = { pass: true } | { pass: false; message: string };

export type ProbeResult = {
  toolCall: ScenarioResult;
  streaming: ScenarioResult;
  structuredOutput: ScenarioResult;
  usage: {
    library: { input: number | null; cacheWrite: number | null; cacheRead: number | null; output: number | null };
    engine: Record<string, unknown> | null;
  };
};

export type ScenarioVerdict = { status: "pass" } | { status: "fail"; failing: ScenarioName[] };

const NAMES: ScenarioName[] = ["toolCall", "streaming", "structuredOutput"];

export function scenarioVerdict(result: ProbeResult): ScenarioVerdict {
  const failing = NAMES.filter((name) => !result[name].pass);
  return failing.length === 0 ? { status: "pass" } : { status: "fail", failing };
}
