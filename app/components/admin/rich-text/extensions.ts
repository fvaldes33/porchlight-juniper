/**
 * The Tiptap schema for section bodies. Bodies are stored as Markdown (GFM),
 * so every node here has to round-trip through @tiptap/markdown: what the
 * editor writes back must render the same in the guide (`~/components/markdown`).
 * test/rich-text.test.ts checks that against the seed content.
 *
 * Underline is off: Markdown has no syntax for it.
 */
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import type { AnyExtension } from "@tiptap/core";
import { Placeholder } from "@tiptap/extensions";
import { Markdown } from "@tiptap/markdown";
import { StarterKit } from "@tiptap/starter-kit";

import { safeHref } from "~/lib/safe-url";

export function bodyExtensions({ placeholder }: { placeholder?: string } = {}): AnyExtension[] {
  return [
    StarterKit.configure({
      underline: false,
      heading: { levels: [2, 3, 4] },
      link: {
        openOnClick: false,
        autolink: true,
        defaultProtocol: "https",
        // Same rule as the guide renderer: a link it would blank out is refused here.
        isAllowedUri: (url) => safeHref(url) !== "",
        HTMLAttributes: { rel: "noopener noreferrer", target: null },
      },
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit.configure({ table: { resizable: false } }),
    Markdown.configure({ indentation: { style: "space", size: 2 } }),
    ...(placeholder ? [Placeholder.configure({ placeholder })] : []),
  ];
}
