import { describe, expect, test } from "bun:test";
import { MarkdownManager } from "@tiptap/markdown";
import { renderToStaticMarkup } from "react-dom/server";

import { bodyExtensions } from "../app/components/admin/rich-text/extensions";
import { Markdown } from "../app/components/markdown";
import { defaultCaregiverGuide } from "../app/content/caregiver.server";
import { defaultGuestGuide } from "../app/content/guest.server";
import { safeHref } from "../app/lib/safe-url";

// The editor's own parser and serializer, without a DOM.
const markdown = new MarkdownManager({
  extensions: bodyExtensions(),
  indentation: { style: "space", size: 2 },
});
const throughEditor = (body: string) => markdown.serialize(markdown.parse(body));
const rendered = (body: string) => renderToStaticMarkup(<Markdown>{body}</Markdown>).replace(/>\s+</g, "><");

const sections = [...defaultGuestGuide.sections, ...defaultCaregiverGuide.sections];

describe("body editor Markdown", () => {
  test.each(sections.map((section) => [section.id, section.body] as const))(
    "%s renders the same after a trip through the editor",
    (_id, body) => {
      const once = throughEditor(body);
      expect(rendered(once)).toBe(rendered(body));
      // And a second trip changes nothing, so opening a section and typing
      // doesn't keep rewriting the rest of it.
      expect(throughEditor(once)).toBe(once);
    },
  );

  test("the seed exercises tables, checklists and both heading levels", () => {
    const all = sections.map((section) => section.body).join("\n");
    expect(all).toContain("| --- |");
    expect(all).toContain("- [ ] ");
    expect(all).toContain("## ");
    expect(all).toContain("### ");
  });

  // What the seed doesn't use, but an owner (or the assistant) might write.
  const EXTRAS = [
    "Call [the vet](tel:+13055550100), mail [us](mailto:hi@example.com) or see [the site](https://example.com/a?b=1).",
    "A [**bold** link](https://example.com) and ~~old~~ news, with `code`.",
    "- Outer\n  - Inner\n  - Inner two\n- Back out",
    "- [x] Done\n- [ ] Not yet",
    "> Quoted advice.\n\nThen a paragraph.",
    "1. One\n2. Two\n\n---\n\nAfter the rule.",
  ];
  test.each(EXTRAS)("%p renders the same after a trip through the editor", (body) => {
    const once = throughEditor(body);
    expect(rendered(once)).toBe(rendered(body));
    expect(throughEditor(once)).toBe(once);
  });

  test("a dangerous link the editor is handed still never renders as one", () => {
    expect(safeHref("javascript:alert(1)")).toBe("");
    expect(safeHref("data:text/html,x")).toBe("");
    expect(safeHref("tel:+13055550100")).toBe("tel:+13055550100");
    expect(rendered(throughEditor("[x](javascript:alert(1))"))).not.toContain("javascript:");
  });
});
