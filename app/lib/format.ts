/**
 * Builds a safe `tel:` URI. Keeps only digits and a leading "+", so the result
 * can never be anything other than a phone link (no `javascript:` etc.).
 */
export function telHref(phone: string): string {
  const trimmed = phone.trim();
  const digits = trimmed.replace(/\D/g, "");
  return `tel:${trimmed.startsWith("+") ? "+" : ""}${digits}`;
}

/** A Google Maps search link for an address (opens the Maps app on phones). */
export function mapsHref(address: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
}
