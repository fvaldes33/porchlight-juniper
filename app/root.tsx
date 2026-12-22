import { isRouteErrorResponse, Links, Meta, Outlet, Scripts, ScrollRestoration } from "react-router";
import { ArrowLeft, Compass } from "lucide-react";

import type { Route } from "./+types/root";
import { StatusPanel } from "./components/doc";
import { Button } from "./components/ui/button";
import { TooltipProvider } from "./components/ui/tooltip";
import "./app.css";

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="robots" content="noindex, nofollow" />
        {/* same-origin: see workers/guard.ts (no-referrer would make form POSTs send Origin: null) */}
        <meta name="referrer" content="same-origin" />
        <meta name="format-detection" content="telephone=no" />
        <meta name="theme-color" content="#f1f1ee" media="(prefers-color-scheme: light)" />
        <meta name="theme-color" content="#121316" media="(prefers-color-scheme: dark)" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <Meta />
        <Links />
      </head>
      <body className="min-h-dvh">
        <TooltipProvider delayDuration={200}>{children}</TooltipProvider>
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  return <Outlet />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let title = "Something went wrong";
  let details = "Please try again in a moment.";
  let stack: string | undefined;

  if (isRouteErrorResponse(error)) {
    if (error.status === 404) {
      title = "Page not found";
      details = "That page doesn't exist.";
    } else if (error.status === 405) {
      title = "Not allowed";
      details = "That action isn't available here.";
    }
  } else if (import.meta.env.DEV && error instanceof Error) {
    details = error.message;
    stack = error.stack;
  }

  return (
    <main className="mx-auto max-w-2xl px-5">
      <StatusPanel icon={Compass} title={title} details={details}>
        <Button asChild variant="outline">
          <a href="/">
            <ArrowLeft data-icon="inline-start" />
            Go to the welcome guide
          </a>
        </Button>
      </StatusPanel>
      {stack && (
        <pre className="mb-10 overflow-x-auto rounded-xl bg-card p-4 text-sm ring-1 ring-border">
          <code>{stack}</code>
        </pre>
      )}
    </main>
  );
}
