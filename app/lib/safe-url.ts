/**
 * The one rule for URLs in guide Markdown, shared by the renderer
 * (`~/components/markdown`) and the admin editor's link control: only
 * http(s), mailto, tel, same-site paths, #anchors and scheme-less relative
 * links survive; javascript:, data:, vbscript:... come back as "".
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

export function safeHref(url: string): string {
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
}
