/** A clock that moves only when the test says so, and runs its timers then. */
import type { Clock } from "../../src/api/api.ts";

export interface FakeClock extends Clock {
  readonly advance: (ms: number) => void;
  /** Moves the time as synchronous work does: it blocks the thread, so no timer runs. */
  readonly block: (ms: number) => void;
  /** The number of timers that wait. */
  readonly pending: () => number;
}

export function fakeClock(start: string): FakeClock {
  let elapsed = 0;
  const timers = new Set<{ readonly due: number; readonly run: () => void }>();
  return {
    now: () => new Date(Date.parse(start) + elapsed),
    steady: () => elapsed,
    after: (ms, run) => {
      const timer = { due: elapsed + ms, run };
      timers.add(timer);
      return () => {
        timers.delete(timer);
      };
    },
    advance: (ms) => {
      elapsed += ms;
      for (const timer of [...timers].filter(({ due }) => due <= elapsed)) {
        timers.delete(timer);
        timer.run();
      }
    },
    block: (ms) => {
      elapsed += ms;
    },
    pending: () => timers.size,
  };
}
