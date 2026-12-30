import { setTimeout as sleep } from "node:timers/promises";
import type { GitResult } from "../git/git.ts";
import { fetchRetryWait } from "../story/fetch-retry.ts";

/** Makes git answer in English, so a refusal on a lock is recognised. */
export const FETCH_ENV = { LC_ALL: "C" };

/** Runs `fetch` again while git refuses it on the lock of a ref; `signal` ends the waits. */
export async function fetchRetrying(fetch: () => Promise<GitResult>, signal?: AbortSignal): Promise<GitResult> {
  for (let attempt = 1; ; attempt += 1) {
    const result = await fetch();
    const wait = fetchRetryWait(attempt, result);
    if (wait === undefined) return result;
    const waited = await sleep(wait, true, signal === undefined ? {} : { signal }).catch(() => false);
    if (!waited) return result;
  }
}
