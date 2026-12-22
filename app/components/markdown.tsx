import ReactMarkdown, { type Components, type UrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";

import { safeHref } from "~/lib/safe-url";
import { cn } from "~/lib/utils";

/**
 * Section bodies are Markdown (GitHub-flavoured: lists, task lists, tables,
 * strikethrough). Safety rules:
 *   - raw HTML is never rendered (`skipHtml`, and no rehype-raw);
 *   - link/image URLs pass through `safeHref` (`~/lib/safe-url`), which the
 *     admin editor's link control uses too;
 *   - images are not rendered (external images are blocked by CSP anyway).
 */

/** react-markdown's hook for every link/image URL: see `safeHref`. */
export const safeUrl: UrlTransform = (url) => safeHref(url);

const components: Components = {
  a({ href, children, node: _node, ...props }) {
    const external = typeof href === "string" && /^https?:/i.test(href);
    return (
      <a href={href || undefined} {...props} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
        {children}
      </a>
    );
  },
  table({ children, node: _node, ...props }) {
    return (
      <div className="prose-table-wrap">
        <table {...props}>{children}</table>
      </div>
    );
  },
};

const remarkPlugins = [remarkGfm];
const disallowedElements = ["img"];

export function Markdown({ children, className }: { children: string; className?: string }) {
  return (
    <div className={cn("prose-guide", className)}>
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        skipHtml
        urlTransform={safeUrl}
        disallowedElements={disallowedElements}
        unwrapDisallowed
        components={components}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
