/** Credentials that would replace the subscription login (ADR-0065). */
const CREDENTIALS = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"];

/**
 * The environment a process started for an agent runs with: `env` without the credentials. Used for the agent
 * itself and for the commands the kernel runs on an agent's behalf, such as a reviewer's proofs. Pure.
 */
export function agentEnv(env: Readonly<Record<string, string | undefined>> | undefined): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(env ?? {}).filter(([name]) => !CREDENTIALS.includes(name)));
}
