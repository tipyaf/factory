import { describe, expect, it } from "vitest";
import { renderTemplate } from "../../../src/story/template.ts";

interface Rendered {
  readonly text: string;
  readonly problems: readonly { readonly code: string; readonly message: string }[];
}

const TEMPLATE = "Write {{target}}.\n{{#problems}}Failed:\n{{problems}}\n{{/problems}}{{^problems}}First try.\n{{/problems}}";

describe("REQ-021/S-1 prompt templates", () => {
  it("REQ-021/S-1/AC-1 drops the section of an empty value and keeps its inverse", () => {
    const rendered: Rendered = renderTemplate(TEMPLATE, { target: "REQ-010/S-1", problems: "" });
    expect(rendered.text).toBe("Write REQ-010/S-1.\nFirst try.\n");
    expect(rendered.problems).toEqual([]);
  });

  it("REQ-021/S-1/AC-1 keeps the section of a non-empty value and drops its inverse", () => {
    const rendered: Rendered = renderTemplate(TEMPLATE, { target: "REQ-010/S-1", problems: "- RED_LINT x" });
    expect(rendered.text).toBe("Write REQ-010/S-1.\nFailed:\n- RED_LINT x\n");
    expect(rendered.problems).toEqual([]);
  });

  it("REQ-021/S-1/AC-2 reports an unknown placeholder and renders it empty", () => {
    const rendered: Rendered = renderTemplate("Hello {{nope}}", { problems: "" });
    expect(rendered.text).toBe("Hello ");
    expect(rendered.problems).toHaveLength(1);
    expect(rendered.problems[0]?.code).toBe("TEMPLATE_UNKNOWN");
    expect(rendered.problems[0]?.message).toContain("nope");
  });

  it("REQ-021/S-1/AC-2 reports a section without its closing marker", () => {
    const rendered: Rendered = renderTemplate("{{#problems}}open", { problems: "" });
    expect(rendered.problems).toHaveLength(1);
    expect(rendered.problems[0]?.code).toBe("TEMPLATE_UNCLOSED");
    expect(rendered.problems[0]?.message).toContain("problems");
  });
});
