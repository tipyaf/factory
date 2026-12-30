export const VERDICT_FILE = ".fx/verdict.yaml";

/** The nth verdict file a verification may claim, from 1. */
export function verdictPath(nth: number): string {
  return nth === 1 ? VERDICT_FILE : `.fx/verdict-${String(nth)}.yaml`;
}

/** The prompt of a run that writes its verdict to `path`. */
export function promptForVerdictPath(prompt: string, path: string): string {
  if (path === VERDICT_FILE) return prompt;
  return `${prompt.replace(/\n?$/, "\n")}Write the verdict to ${path}, not to ${VERDICT_FILE}.\n`;
}
