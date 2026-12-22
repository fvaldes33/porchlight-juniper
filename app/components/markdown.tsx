import ReactMarkdown, { type Components, type UrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";

import { cn } from "~/lib/utils";

/**
 * Section bodies are Markdown (GitHub-flavoured: lists, task lists, tables,
 * strikethrough). Safety rules:
 *   - raw HTML is never rendered (`skipHtml`, and no rehype-raw);
 *   - link/image URLs pass through `safeUrl`: only http(s), mailto, tel,
 *     same-site paths and #anchors survive; javascript:, data:, vbscript:...
 *     become an empty href;
 *   - images are not rendered (external images are blocked by CSP anyway).
 */
const SAFE_PROTOCOL = /^(https?:|mailto:|tel:)/i;

/** Drops U+0000-U+0020 (controls + space) and U+007F, which browsers ignore inside a scheme. */
function stripIgnorable(input: string): string {
  let out = "";
  for (const ch of input) {
    const code = ch.charCodeAt(0);
    if (code > 0x20 && code !== 0x7f) out += ch;
  }
  return out;
}

export const safeUrl: UrlTransform = (url) => {
  // Strip whitespace/control characters browsers ignore inside a scheme
  // ("java\tscript:"), and check the percent-decoded form too.
  const value = stripIgnorable(url);
  let decoded = value;
  try {
    decoded = stripIgnorable(decodeURIComponent(value));
  } catch {
    return "";
  }
  if (/^(javascript|data|vbscript|file|blob):/i.test(decoded)) return "";
  if (value.startsWith("#") || (value.startsWith("/") && !value.startsWith("//"))) return value;
  if (SAFE_PROTOCOL.test(value)) return value;
  // Relative links without a scheme ("kitchen-coffee") are fine; anything with another scheme is not.
  if (!/^[a-z][a-z0-9+.-]*:/i.test(decoded) && !value.startsWith("//") && !value.startsWith("\\")) return value;
  return "";
};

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
