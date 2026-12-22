/**
 * Router context carrying the Worker's `env` and `ctx` into loaders/actions.
 * workers/app.ts populates it on every request (after the IP gate):
 *
 *   const { env } = context.get(cloudflareContext);
 */
import { createContext } from "react-router";

export interface CloudflareContext {
  env: Env;
  ctx: ExecutionContext;
}

export const cloudflareContext = createContext<CloudflareContext>();
