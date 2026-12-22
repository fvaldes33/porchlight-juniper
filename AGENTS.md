# AGENTS.md

**Read and follow [`guardrails.md`](./guardrails.md) before you start and before you finish.** All five checks must pass with 0 errors and 0 warnings:

```sh
bun run typecheck && bun run lint && bun run build && bun test && bunx react-doctor . --no-score
```

Key security invariants (details in guardrails.md):

- Guide content is server-only: seed content goes in `app/content/*.server.ts`, never in client code or `build/client`. Locked pages return `{ unlocked: false }` and no guide content.
- `.server.ts` is the boundary for secrets, R2, D1, sessions, and loader/action logic.
- The access check (network / invite / public, stored in D1 and closed until setup is finished) runs before static assets (`run_worker_first: true`, `guardedFetch` first) and fails closed. The exemption list in `workers/ip-gate.ts` is exact.
- Admin and caregiver roles are isolated: separate PINs, cookie scopes, names, and paths (`/admin` vs `/caregiver`). The caregiver guide is opt-in (Settings; its code hashed in D1).
- `SESSION_SECRET`, `ADMIN_PIN` and the hardening knobs (Turnstile, Access) stay Worker secrets/vars, never settings.
- Drizzle on D1 (`*.sql.ts` tables, drizzle-kit migrations, wrangler applies them). Don't hand-roll what a library does. Assign every awaited value to a named const (lint-enforced).
- PIN/save forms stay real HTML posts. Server-side zod validation is authoritative. Keep `Referrer-Policy: same-origin`.
- Never touch the owner's dev server (port 5173). Stop only PIDs you started.
