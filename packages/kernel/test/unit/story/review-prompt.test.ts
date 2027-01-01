import { describe, expect, it } from "vitest";
import { withoutCodes } from "../../support/prompt-quotes.ts";
import { repoTemplates } from "../../support/prompt-templates.ts";

type ReviewPrompt = (input: Readonly<Record<string, unknown>>) => string;

async function loadReviewPrompt(): Promise<ReviewPrompt> {
  const module = (await import("../../../src/story/prompts.ts")) as unknown as { readonly reviewPrompt: ReviewPrompt };
  return module.reviewPrompt;
}

const STORY_TEXT = "## Behaviour\nDouble and half a number.";

function added(path: string, lines: readonly string[]): string {
  return [`diff --git a/${path} b/${path}`, "new file mode 100644", "--- /dev/null", `+++ b/${path}`, `@@ -0,0 +1,${String(lines.length)} @@`, ...lines.map((line) => `+${line}`), ""].join("\n");
}

const PRODUCT = added("packages/demo/src/pay.ts", ["export const pay = 1;", "// PRODUCT-MARKER"]);
const DELETED = "diff --git a/packages/demo/src/old.ts b/packages/demo/src/old.ts\ndeleted file mode 100644\n--- a/packages/demo/src/old.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-old\n";
const IMAGE = "diff --git a/packages/demo/logo.png b/packages/demo/logo.png\nnew file mode 100644\nBinary files /dev/null and b/packages/demo/logo.png differ\n";
const LARGE = added("packages/demo/test/unit/large.test.ts", Array.from({ length: 3000 }, (_, index) => `// LARGE-TEST-MARKER ${String(index)} ${"x".repeat(20)}`));
const SMALL = added("packages/demo/test/unit/small.test.ts", ["// SMALL-MARKER"]);
const INPUT = {
  target: "REQ-010/S-1",
  templates: repoTemplates(),
  storyPath: "s.md",
  storyText: STORY_TEXT,
  rules: [{ id: "TST-001", text: "Name the AC." }],
  component: "packages/demo",
  problems: [],
};

describe("REQ-011/S-3 the review prompt", () => {
  it("REQ-011/S-3/AC-1 a diff under the limit is whole, in the order of git", async () => {
    const reviewPrompt = await loadReviewPrompt();
    const diff = SMALL + PRODUCT + "x".repeat(20_000);
    const prompt = reviewPrompt({ ...INPUT, diff });
    for (const text of [".fx/review.yaml", "8", STORY_TEXT, "TST-001", diff]) expect(prompt).toContain(text);
    expect(prompt).not.toContain("too long");
    expect(prompt).not.toContain(".fx/story.diff");
  });

  it("REQ-011/S-3/AC-1 over the limit, the product code comes first and each file left out is named, none is cut", async () => {
    const reviewPrompt = await loadReviewPrompt();
    const prompt = reviewPrompt({ ...INPUT, diff: PRODUCT + DELETED + IMAGE + LARGE + SMALL });
    expect(prompt).toContain(PRODUCT.trimEnd());
    expect(prompt).toContain("SMALL-MARKER");
    expect(prompt).not.toContain("LARGE-TEST-MARKER");
    const [list = "", rest = ""] = prompt.split("## Diff of the story branch");
    for (const line of ["packages/demo/src/pay.ts: +2 -0", "packages/demo/src/old.ts: +0 -1, deleted", "packages/demo/logo.png: binary", "packages/demo/test/unit/large.test.ts: +3000 -0", "packages/demo/test/unit/small.test.ts: +1 -0"]) expect(list).toContain(`- ${line}\n`);
    const [, left = ""] = rest.split("too long");
    expect(left).toContain("- packages/demo/test/unit/large.test.ts");
    expect(left).not.toContain("small.test.ts");
    expect(left).not.toContain("pay.ts");
    // The lines that a file left out has lost are in no file of the worktree but this one.
    expect(left).toContain("`.fx/story.diff`");
  });

  it("REQ-011/S-3/AC-1 over the limit, a source of the component goes before any other source, and any source before a document, a record or a test", async () => {
    const reviewPrompt = await loadReviewPrompt();
    // Each is over half of the limit: one alone fits.
    const long = (path: string): string => added(path, [`// ${path}`, "x".repeat(45_000), `// end of ${path}`]);
    /** The path of `paths` whose diff is in the prompt, whole; every other one is named after it, with the file that holds its diff. */
    const shown = (paths: readonly string[]): string[] => {
      const [, diff = ""] = reviewPrompt({ ...INPUT, diff: paths.map(long).join("") }).split("## Diff of the story branch");
      const [, left = ""] = diff.split("too long");
      expect(left).toContain("`.fx/story.diff`");
      const kept = paths.filter((path) => diff.includes(`+// ${path}\n`));
      expect(paths.filter((path) => left.includes(`\n- ${path}\n`))).toEqual(paths.filter((path) => !kept.includes(path)));
      for (const path of kept) expect(diff.includes(long(path).trimEnd()), `${path} is whole`).toBe(true);
      return kept;
    };
    const [own, other] = ["packages/demo/src/pay.ts", "packages/core/src/sum.ts"];
    expect(shown([other, own])).toEqual([own]);
    expect(shown([other, own, "CHANGELOG.md"]), "two files left out").toEqual([own]);
    for (const path of ["CHANGELOG.md", "docs/kernel/schema.json", ".factory/state/gates.jsonl", "packages/core/test/sum.ts", "packages/core/src/sum.test.ts", "packages/demo/test/support/pay.ts", "packages/demo/test/fixtures/playbooks/a.md"]) {
      expect(shown([path, own]), path).toEqual([own]);
      expect(shown([path, other]), path).toEqual([other]);
    }
    // What the agents or the kernel obey is a source, whatever its extension.
    for (const path of ["packages/demo/playbooks/developer.md", "packages/demo/playbooks/prompts/green.md", ".factory/rules/TST-001.md", ".factory/project.yaml", "CLAUDE.md", "scripts/macos-integration-tests.txt"]) expect(shown(["CHANGELOG.md", path]), path).toEqual([path]);
    expect(shown([other, "packages/demo/playbooks/developer.md"])).toEqual(["packages/demo/playbooks/developer.md"]);
  });

  it.each([["a carriage return", "\r"], ["a line separator", "\u2028"]])("REQ-011/S-3/AC-1 %s in a line of code does not start another file", async (_, mark) => {
    const reviewPrompt = await loadReviewPrompt();
    const code = added("packages/demo/src/pay.ts", [`x${mark}diff --git a/t b/t`, "++ b/packages/demo/test/x", "y".repeat(90_000)]);
    const prompt = withoutCodes(reviewPrompt({ ...INPUT, diff: code + SMALL }));
    expect(prompt).toContain("- packages/demo/src/pay.ts: +3 -0\n- packages/demo/test/unit/small.test.ts: +1 -0\n--- END changed files ---\n\n## Diff");
    expect(prompt.split("too long")[1]).toContain("- packages/demo/src/pay.ts");
  });
});
