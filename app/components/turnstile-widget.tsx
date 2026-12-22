import { useEffect, useRef } from "react";

/**
 * Cloudflare Turnstile inside a PIN form (see app/lib/turnstile.server.ts).
 * Rendered explicitly after hydration (implicit rendering would add DOM that
 * React then sees as a hydration mismatch). The widget adds a hidden
 * `cf-turnstile-response` input to this container, so the native form post
 * carries the token. The script comes from challenges.cloudflare.com, which
 * the CSP allows only while Turnstile is configured.
 */

interface TurnstileApi {
  render(container: HTMLElement, options: { sitekey: string; theme?: "auto"; size?: "flexible" }): string;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let loading: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_SRC;
    script.async = true;
    script.addEventListener("load", () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("turnstile missing"))));
    script.addEventListener("error", () => {
      loading = null;
      reject(new Error("turnstile failed to load"));
    });
    document.head.appendChild(script);
  });
  return loading;
}

export function TurnstileWidget({ siteKey }: { siteKey: string }) {
  const container = useRef<HTMLDivElement>(null);

  // Syncs with an external widget (script + iframe), so an effect is the right tool here.
  useEffect(() => {
    let widgetId: string | undefined;
    let active = true;
    const mount = async () => {
      try {
        const api = await loadTurnstile();
        if (active && container.current) widgetId = api.render(container.current, { sitekey: siteKey, theme: "auto", size: "flexible" });
      } catch {
        // The server rejects the post without a token and says why.
      }
    };
    void mount();
    return () => {
      active = false;
      if (widgetId) window.turnstile?.remove(widgetId);
    };
  }, [siteKey]);

  return <div ref={container} className="min-h-[65px]" />;
}
