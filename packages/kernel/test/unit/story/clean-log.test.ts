import { describe, expect, it } from "vitest";
import { splitLog } from "../../../src/story/clean-log.ts";

const NOW = "2026-12-29T10:11:12.000Z";

describe("splitLog", () => {
  it("REQ-080/S-4/AC-3 keeps the lines of an entry together, and the three parts joined give the content", () => {
    const header = "# Log\n\nOne entry per event.\n";
    const old = "2026-12-19T08:00Z [ada] started\n  a detail\n\n";
    const recent = "2026-12-29T09:00:30Z [ben] goes on\n  since 2026-12-01T08:00Z\n";
    const split = splitLog(header + old + recent, NOW, 7);
    expect(split).toEqual({ header, old, recent, counts: { old: 1, recent: 1 } });
    expect([split?.header, split?.old, split?.recent].join("")).toBe(header + old + recent);
  });

  it("REQ-080/S-4/AC-3 an entry as old as the delay stays and one second more moves it, whatever the order of the entries", () => {
    const before = "2026-12-22T10:11:11Z one second too old\n";
    const exact = "2026-12-22T10:11:12Z as old as the delay\n";
    const minuteBefore = "2026-12-22T10:11Z the start of that minute\n";
    const minuteAfter = "2026-12-22T10:12Z the next minute";
    const content = exact + before + minuteBefore + minuteAfter;
    expect(splitLog(content, NOW, 7)).toEqual({ header: "", old: before + minuteBefore, recent: `${exact}${minuteAfter}`, counts: { old: 2, recent: 2 } });
    expect(splitLog(content, NOW, 8)).toEqual({ header: "", old: "", recent: content, counts: { old: 0, recent: 4 } });
    expect(splitLog(content, NOW, 6)).toEqual({ header: "", old: content, recent: "", counts: { old: 4, recent: 0 } });
  });

  it("REQ-080/S-4/AC-3 a content where no line begins with a UTC time has no entry", () => {
    const noEntry = ["", "# Log\n", " 2026-12-19T08:00Z indented\n", "- 2026-12-19T08:00Z in a list\n", "2026-12-19T08:00 no zone\n", "2026-12-19T08:00+01:00 another zone\n", "2026-12-19 a date\n"];
    for (const content of noEntry) expect(splitLog(content, NOW, 7), JSON.stringify(content)).toBeNull();
  });
});
