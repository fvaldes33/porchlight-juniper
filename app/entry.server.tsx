import type { EntryContext, RouterContextProvider } from "react-router";
import { ServerRouter } from "react-router";
import { isbot } from "isbot";
import { renderToReadableStream } from "react-dom/server";
import { cloudflareContext } from "./lib/cloudflare.server";
import { TURNSTILE_ORIGIN, turnstileSiteKey } from "./lib/turnstile.server";

/**
 * Production documents get a strict Content-Security-Policy with a fresh
 * per-request nonce. React Router applies the nonce to its inline scripts and
 * to <Scripts>/<ScrollRestoration>; React applies it to its own inline scripts.
 * Skipped in `vite dev`, where Vite injects its own inline HMR scripts.
 */
function createNonce(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
}

/**
 * With Turnstile configured, its script and iframe origin is allowed too
 * (challenges.cloudflare.com, Cloudflare's own).
 */
function documentCsp(nonce: string, turnstile: boolean): string {
  const extra = turnstile ? ` ${TURNSTILE_ORIGIN}` : "";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'${extra}`,
    ...(turnstile ? [`frame-src ${TURNSTILE_ORIGIN}`] : []),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export default async function handleRequest(
  request: Request,
  responseStatusCode: number,
  responseHeaders: Headers,
  routerContext: EntryContext,
  loadContext: RouterContextProvider,
) {
  let shellRendered = false;
  const userAgent = request.headers.get("user-agent");
  const nonce = import.meta.env.DEV ? undefined : createNonce();

  const body = await renderToReadableStream(
    <ServerRouter context={routerContext} url={request.url} nonce={nonce} />,
    {
      nonce,
      onError(error: unknown) {
        responseStatusCode = 500;
        // Log streaming rendering errors from inside the shell.  Don't log
        // errors encountered during initial shell rendering since they'll
        // reject and get logged in handleDocumentRequest.
        if (shellRendered) {
          console.error(error);
        }
      },
    },
  );
  shellRendered = true;

  // Ensure requests from bots and SPA Mode renders wait for all content to load before responding
  // https://react.dev/reference/react-dom/server/renderToPipeableStream#waiting-for-all-content-to-load-for-crawlers-and-static-generation
  if ((userAgent && isbot(userAgent)) || routerContext.isSpaMode) {
    await body.allReady;
  }

  responseHeaders.set("Content-Type", "text/html; charset=utf-8");
  if (nonce) {
    const { env } = loadContext.get(cloudflareContext);
    responseHeaders.set("Content-Security-Policy", documentCsp(nonce, turnstileSiteKey(env) !== null));
  }
  return new Response(body, {
    headers: responseHeaders,
    status: responseStatusCode,
  });
}
