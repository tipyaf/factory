import { describe, expect, it } from "vitest";
import { resolveAnchor, slug } from "../../../src/gate/anchor.ts";
import { memoryFs } from "../../support/memory-fs.ts";

const ROOT = "/r";
const STORY_PATH = ".factory/requests/REQ-001/stories/S-1.md";

function storyText(): string {
  const lines = ["---", "format: 1", "id: S-1", "request: REQ-001", "---", "## Behaviour", "Text."];
  while (lines.length < 27) lines.push("");
  lines.push("## Acceptance criteria", "### AC-1 — Works", "### AC-2 — Rejects X", "Given a", "When b", "Then c", "Level: unit");
  lines.push("", "```", "## Hidden heading", "```", "## Out of scope", "## What's new: v2 (beta)", "### AC-12 — Twelve");
  return lines.join("\n");
}

const FS = memoryFs({
  [`${ROOT}/${STORY_PATH}`]: storyText(),
  [`${ROOT}/docs/x.md`]: "# Guide\r\n\r\n## Out of scope\r\nText.\r\n",
  [`${ROOT}/README.md`]: "Read me.",
});

describe("REQ-003/S-2 resolve anchors", () => {
  it("REQ-003/S-2/AC-1 resolves an AC", async () => {
    expect(await resolveAnchor(ROOT, `${STORY_PATH}#AC-2`, FS)).toEqual({ ok: true, path: STORY_PATH, line: 30 });
    expect(await resolveAnchor(ROOT, `${STORY_PATH}#AC-1`, FS)).toEqual({ ok: true, path: STORY_PATH, line: 29 });
    expect(await resolveAnchor(ROOT, `${STORY_PATH}#AC-12`, FS)).toEqual({ ok: true, path: STORY_PATH, line: 41 });
  });

  it("REQ-003/S-2/AC-1 resolves the front matter id and a bare path", async () => {
    expect(await resolveAnchor(ROOT, `${STORY_PATH}#S-1`, FS)).toEqual({ ok: true, path: STORY_PATH, line: 3 });
    expect(await resolveAnchor(ROOT, "README.md", FS)).toEqual({ ok: true, path: "README.md", line: 1 });
    expect(await resolveAnchor(ROOT, "docs/../README.md#", FS)).toMatchObject({ ok: false, code: "ANCHOR_TARGET_MISSING" });
  });

  it("REQ-003/S-2/AC-2 resolves a heading slug", async () => {
    expect(await resolveAnchor(ROOT, `${STORY_PATH}#out-of-scope`, FS)).toEqual({ ok: true, path: STORY_PATH, line: 39 });
    expect(await resolveAnchor(ROOT, `${STORY_PATH}#whats-new-v2-beta`, FS)).toEqual({ ok: true, path: STORY_PATH, line: 40 });
    expect(await resolveAnchor(ROOT, "docs/x.md#out-of-scope", FS)).toEqual({ ok: true, path: "docs/x.md", line: 3 });
    expect(await resolveAnchor(ROOT, "./docs/x.md#guide", FS)).toEqual({ ok: true, path: "docs/x.md", line: 1 });
  });

  it("REQ-003/S-2/AC-2 slugs keep letters, digits, spaces and hyphens", () => {
    expect(slug("Out of scope")).toBe("out-of-scope");
    expect(slug("What's new: v2 (beta)")).toBe("whats-new-v2-beta");
    expect(slug("AC-1 — Works")).toBe("ac-1--works");
    expect(slug("Étape 3_b")).toBe("étape-3b");
  });

  it("REQ-003/S-2/AC-3 missing target", async () => {
    expect(await resolveAnchor(ROOT, `${STORY_PATH}#AC-9`, FS)).toEqual({
      ok: false,
      code: "ANCHOR_TARGET_MISSING",
      message: `\`AC-9\` not found in ${STORY_PATH}`,
    });
    expect(await resolveAnchor(ROOT, "docs/x.md#AC-1", FS)).toMatchObject({ ok: false, code: "ANCHOR_TARGET_MISSING" });
    expect(await resolveAnchor(ROOT, `${STORY_PATH}#hidden-heading`, FS)).toMatchObject({ ok: false, code: "ANCHOR_TARGET_MISSING" });
  });

  it("REQ-003/S-2/AC-4 path escaping the repository", async () => {
    for (const anchor of ["../outside.md#x", "/etc/passwd#x", "docs/../../x.md"]) {
      expect(await resolveAnchor(ROOT, anchor, FS), anchor).toMatchObject({ ok: false, code: "ANCHOR_OUTSIDE_REPO" });
    }
    expect(await resolveAnchor(ROOT, "../outside.md#x", FS)).toEqual({
      ok: false,
      code: "ANCHOR_OUTSIDE_REPO",
      message: "`../outside.md` is outside the repository",
    });
    expect(await resolveAnchor(ROOT, "..notes/x.md", FS)).toMatchObject({ ok: false, code: "ANCHOR_FILE_MISSING" });
  });

  it("REQ-003/S-2/AC-5 missing file", async () => {
    expect(await resolveAnchor(ROOT, ".factory/requests/REQ-001/stories/S-99.md#AC-1", FS)).toEqual({
      ok: false,
      code: "ANCHOR_FILE_MISSING",
      message: "file not found: .factory/requests/REQ-001/stories/S-99.md",
    });
  });
});
