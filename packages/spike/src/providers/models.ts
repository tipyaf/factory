import { createClaudeCode } from "ai-sdk-provider-claude-code";
import type { LanguageModel } from "ai";
import { engineEnv } from "../compare/engine-env.ts";

/** The library model that drives the engine command on the subscription login, never an API key (ADR-0065). */
export function engineModel(model: string, command: string, env: Record<string, string | undefined>): LanguageModel {
  const provider = createClaudeCode({
    defaultSettings: {
      pathToClaudeCodeExecutable: command,
      // The provider merges these over its own allowlist; `undefined` removes a key.
      env: { ...engineEnv(env), ANTHROPIC_API_KEY: undefined, ANTHROPIC_AUTH_TOKEN: undefined },
    },
  });
  return provider(model);
}
