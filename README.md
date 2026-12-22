# Porchlight

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/fvaldes33/porchlight)

**A house manual your guests can talk to.** A guest guide and a private caregiver guide for your home, laid out like a documentation site and edited live in the browser. Guests ask questions in plain words and get an answer page built from the guide itself: steps, checklists, photos, the Wi-Fi card. It runs entirely on Cloudflare (Workers, R2, Workers AI), with no servers to run and no API keys.

![Asking how to open the hot tub: the answer page has the headline answer, numbered steps and a photo from the guide](docs/screenshots/answer-board.png)

- **Set up in a few minutes, by talking.** Deploy, open `/admin`, and a five-step wizard takes it from there: your house's name and Wi-Fi, "this is my home network" in one tap, the caregiver guide, then an interview where the assistant asks about the house one question at a time and writes the guide as you answer.
- **Ask the house.** "How do I make espresso?" puts the numbered steps up on the page. "What do we do before we leave?" gives a checklist guests can tick off. The model only points at things; the server fills in the real Wi-Fi password, phone numbers, addresses and photos from your guide, so it can't invent them.
- **A caregiver guide behind a PIN.** Emergency contacts, kids' routines, allergies, shutoffs. Its assistant knows both guides, and urgent questions put the **Call 911** card and the house address first.
- **Three ways in.** Only your home Wi-Fi, a private link per guest stay that expires on check-out, or fully public.
- **Photos.** Drop "where's the breaker panel" photos into any section. They're resized in the browser and their location data is removed before upload.
- **A printable welcome sign.** Two QR codes for the fridge: join the Wi-Fi, then open the guide.
- **Edit everything at `/admin`, or just say what changed.** Sections in a rich-text editor (stored as Markdown), quick facts (tap to call, tap to copy), drag to reorder. Or type "we got a new espresso machine: …" and the assistant drafts the edit into the editor for you to review and save.

<table>
<tr>
<td width="62%"><img src="docs/screenshots/caregiver-emergency.png" alt="Caregiver assistant answering an allergic reaction question with the emergency card first"></td>
<td><img src="docs/screenshots/phone.png" alt="The answer on a phone, with the assistant tucked into a bar at the bottom"></td>
</tr>
<tr>
<td><img src="docs/screenshots/stays.png" alt="Stays: a private link per guest stay, with status and revoke"></td>
<td><img src="docs/screenshots/welcome-sign.png" alt="The printable welcome sign with Wi-Fi and guide QR codes"></td>
</tr>
</table>

## Contents

- [Quick start](#quick-start)
- [Updating](#updating)
- [Who can open the guide](#who-can-open-the-guide)
- [Configuration](#configuration)
- [Editing the guide](#editing-the-guide)
- [Ask the house](#ask-the-house)
- [Security model](#security-model)
- [Local development](#local-development)
- [Project layout](#project-layout)

## Quick start

**One click:** press **Deploy to Cloudflare** above. It forks the repo into your GitHub account, creates the R2 bucket and the D1 database, and asks for two secrets: `SESSION_SECRET` and `ADMIN_PIN`. When it's done, open `https://porchlight.<you>.workers.dev/admin`, enter your admin PIN, and follow the setup wizard.

**By hand** (you need a Cloudflare account, the free plan works, and [Bun](https://bun.sh)):

```sh
git clone https://github.com/fvaldes33/porchlight.git && cd porchlight
bun install
bunx wrangler login
bunx wrangler r2 bucket create porchlight-content

bunx wrangler secret put SESSION_SECRET   # e.g. `openssl rand -hex 32`
bunx wrangler secret put ADMIN_PIN        # a long passphrase for /admin

bun run deploy                            # builds, deploys (creating the D1 database), migrates it
```

Then open `/admin` and follow the wizard:

1. **House.** The guide's name and your Wi-Fi, with a live preview of the card guests see first.
2. **Who gets in.** Press **This is my home network** while you're on your Wi-Fi, then pick a mode (below).
3. **Caregivers.** Turn the caregiver guide on and choose its code, or skip it.
4. **Content.** Get interviewed by the assistant, start from the sample house, or start blank.
5. **Open.** Check the summary and open the guide. Next stop: the printable welcome sign.

Until you finish, the guide shows "This guide isn't set up yet" to everyone, home network included.

**Your own domain (optional):** in the Cloudflare dashboard, Workers & Pages → porchlight → Settings → Domains & Routes → Add → Custom domain. Deploys leave it in place, because `wrangler.jsonc` lists no routes.

## Updating

The Deploy button copies this repo into your GitHub account (a copy, not a fork) and redeploys on every push to that copy. To pull in new Porchlight versions, link your copy to this repo once, then merge:

```sh
git clone https://github.com/<you>/<your-copy>.git && cd <your-copy>
git remote add upstream https://github.com/fvaldes33/porchlight.git
git fetch upstream

# Once: record which Porchlight version your copy started from. `-s ours` keeps
# every file of yours (your Worker name and database_id in wrangler.jsonc).
git merge -s ours --allow-unrelated-histories -m "Link to upstream Porchlight" \
  $(git rev-list -1 --before="<the day you deployed>" upstream/main)

# Every update after that:
git merge upstream/main
git push    # redeploys, and applies any new database migrations
```

## Who can open the guide

Pick a mode in the wizard, or later under **Settings** in `/admin`:

| Mode | Who gets in | Good for |
| --- | --- | --- |
| Home network only (default) | Devices on your home networks | Family homes: whoever is on your Wi-Fi |
| Home network + private links | Your networks, plus anyone with a private link for a stay that's open right now | Short-term rentals, house sitters |
| Anyone with the address | Everyone | A public house manual. Keep secrets out of the guest guide |

Home networks are addresses or ranges (IPv4, IPv6, CIDR). **This is my home network** adds the one you're on (an IPv6 connection is added as its `/64`, since home routers rotate device addresses inside it). Mesh extenders and hotspots can have their own address: add each one.

On top of that, the caregiver guide and `/admin` each have their own code, and you can put Turnstile and a Cloudflare Access login in front of `/admin`.

**[Read the access guide →](docs/access.md)** for every mode step by step, how to check each one, and what every blocked page means.

## Configuration

Site settings (the access mode, home networks, the caregiver guide and its code, the assistant switch) live in D1 and are edited in `/admin`. What stays in the deploy config:

| Name | Kind | What it does |
| --- | --- | --- |
| `SESSION_SECRET` | secret | Signs every session cookie and stay link. 32+ random characters. |
| `ADMIN_PIN` | secret | Unlocks `/admin`. Use a long passphrase: `/admin` is reachable from anywhere. |
| `DB` | D1 binding | Settings and stays. Created on the first deploy; schema in `app/db/schema.ts`. |
| `CONTENT_BUCKET` | R2 binding | Where the guides and photos live. |
| `AI` | Workers AI binding | The assistants. Remove the `ai` block or set `ASK_ASSISTANT=off` to turn them off. |
| `AI_MODEL` | var | The model for all three assistants. A Workers AI model with tool calling (default `@cf/zai-org/glm-5.3`), or a catalog model such as `anthropic/claude-haiku-5.5` or `openai/gpt-6-luna` (see [Choosing a model](#choosing-a-model)). |
| `AI_GATEWAY_ID` | var | Route the assistants through an [AI Gateway](https://developers.cloudflare.com/ai-gateway/) for logs, caching and spend limits. |
| `ASK_LIMITER`, `PIN_LIMITER` | rate limit bindings | Per-IP limits for the assistants (20/min) and PIN attempts (10/min per area). |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | var, secret | Optional [Turnstile](https://developers.cloudflare.com/turnstile/) on the PIN forms. Worth it in the link and public modes. With it on, unlocking needs JavaScript. |
| `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` | vars | Optional: require a [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/applications/) login for `/admin`, checked in the Worker itself, so the `workers.dev` URL can't skip it. |

The hardening knobs (Turnstile, Access) stay in the deploy config on purpose: someone who learns the admin PIN can't switch them off. **Settings** shows whether each is on.

Upgrading from a version configured with `ACCESS_MODE`, `ALLOWED_IPS` and `CAREGIVER_PIN`? Nothing to do: they keep working until your next visit to `/admin`, which copies them into the database (the PIN hashed). After that you can delete them.

For local development, copy `.dev.vars.example` to `.dev.vars`.

## Editing the guide

Open `/admin` and enter the admin PIN. The sidebar has four views:

- **Edit guide.** Guest and caregiver tabs: titles, Wi-Fi, the emergency address, and sections. Each section has a title, URL id, icon, summary, a body you edit in a rich-text editor with a small toolbar and Markdown shortcuts (headings, lists, checklists, links; tables keep working). It's stored as Markdown, and raw HTML is never rendered, quick facts, and photos. Drag sections and facts to reorder them. **Save changes** validates everything on the server and goes live right away; if something is wrong, nothing is saved and the problems are highlighted.
- **Stays.** Private links for the "Home network + private links" mode.
- **Welcome sign.** A printable page with a Wi-Fi QR code (phones offer to join) and a QR code for the guide, or for one stay's private link.
- **Settings.** Who can open the guide, home networks, the caregiver guide and its code, the assistant switch.

**Tell it what changed.** Above the editor, describe a change in plain words ("add a section about the laundry room…", "the Wi-Fi password is now …"). The assistant sends back structured edits (update, add or remove a section, replace quick facts, change settings). The server applies them to a copy of your current draft, checks the result with the same rules as a save, and loads it into the editor as unsaved changes. Review it, then **Save** or **Undo**. It never saves on its own and never touches photos.

![The editor's assistant after drafting a new Laundry section, with Undo and the unsaved-changes bar](docs/screenshots/editor-assistant.png)

**Photos** are re-encoded to JPEG in the browser (at most 2000px, which removes EXIF and GPS), checked again on the server, and stored next to the guides in R2. Each photo is served only to people who can read its guide. Photos no guide uses any more are deleted on the next save.

Don't put door or alarm codes in the guest guide. Put them in the caregiver guide, or keep them out of the site.

## Ask the house

The assistant answers from your guide only. By default it runs on Workers AI, so there's no API key and it's billed to your Cloudflare account, with a free daily allowance. An answer takes a few seconds.

How it works (adapted from a generative-canvas pattern):

1. The model gets your guide as text and two tools: `showOnCanvas` and `suggestFollowUps`.
2. `showOnCanvas` takes a short list of blocks. Some it writes itself (an answer headline, steps, a checklist, a note). Others are **pointers**: `wifi`, `facts` from a section, `photos` by id, a `section` card, the `emergency` card.
3. The server resolves every pointer against the guide the asker is allowed to read and streams the finished page to the browser. A pointer that doesn't resolve is dropped and reported back to the model. So the model never types a password, a phone number or an address.
4. The page is rendered with the guide's own components, and the chat stays beside it (a dock on desktop, a bottom sheet on phones).

The guest assistant (`/ask`) only ever sees the guest guide. The caregiver assistant (`/caregiver/ask`) sees both, and only after the caregiver PIN.

### Choosing a model

"Ask the house", the editor's assistant and the setup interview all use one model, set by `AI_MODEL`.

- **Leave it unset** for `@cf/zai-org/glm-5.3` on Workers AI. It handles the tools well and fits in the free daily allowance.
- **Any other Workers AI model** with tool calling works too: give its `@cf/...` id.
- **Claude, GPT, Gemini and the rest** of [Cloudflare's model catalog](https://developers.cloudflare.com/ai/models/) work through the same `AI` binding: set `AI_MODEL` to the catalog name, for example `anthropic/claude-haiku-5.5` or `openai/gpt-6-luna`. These go through [AI Gateway](https://developers.cloudflare.com/ai-gateway/) and are paid from your account's [Unified Billing](https://developers.cloudflare.com/ai-gateway/features/unified-billing/) credits (the provider's price plus a 5% fee on credit purchases), so there's still no provider API key. Load credits under **AI Gateway** in the dashboard first; without them every answer fails with "Insufficient unified billing credits" in the Worker's logs. Requests use your account's `default` gateway unless `AI_GATEWAY_ID` names another.

Set it in your copy's `wrangler.jsonc`, so every deploy keeps it (a variable added only in the dashboard is replaced on the next deploy):

```jsonc
"vars": { "AI_MODEL": "anthropic/claude-haiku-5.5" }
```

## Security model

- **Every request goes through the Worker first** (`run_worker_first: true`), so the access check covers pages, data requests and unknown paths as well as the assets. Only these get past it without access: exactly `/admin`, `/admin.data`, `/admin/media/<photo id>`, `/admin/assist` and `/admin/interview` (all behind `ADMIN_PIN`), built files under `/assets/`, favicons, and `/join/<token>` in the private-links mode.
- **Locked pages carry nothing.** Locked caregiver and admin responses are `{ unlocked: false }` and no guide content. Content lives in `*.server.ts` modules and R2 and never ships in the client bundle; a test scans `build/client` for every sample string after each build.
- **Separate roles.** Caregiver and admin sessions have their own PIN, signed scope, cookie name and path (`/caregiver`, `/admin`); one never unlocks the other. Changing a PIN signs everyone out of that area.
- **PIN forms** are real HTML posts (they work without JavaScript), rate limited per IP, optionally behind Turnstile, and compared in constant time.
- **Headers on every response:** `noindex`, `no-store`, `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`, and a nonce-based CSP on pages. Photos are served with `default-src 'none'; sandbox`.
- **Settings are data, secrets are not.** The caregiver code is stored as salted PBKDF2-SHA256; `SESSION_SECRET` and `ADMIN_PIN` never leave the Worker's secrets.
- **Fails closed.** Missing secrets mean 503, an unfinished setup or no home networks means nobody gets in, and settings that can't be read mean "unavailable" (503) instead of letting requests through.

Treat the admin PIN like a house key: whoever has it can read and change everything.

## Local development

```sh
cp .dev.vars.example .dev.vars   # local secrets
bun install
bun run dev                      # migrates the local D1, then http://localhost:5173
```

In `bun run dev` the access check is open, so you can browse everything; set `DEV_BYPASS_IP_GATE=false` in `.dev.vars` to try it for real. Production builds ignore that variable entirely. The assistants use the remote Workers AI binding in dev, so run `bunx wrangler login` first.

Changing the schema: edit the tables in `app/lib/*.sql.ts`, run `bun run db:generate` (drizzle-kit writes a migration to `drizzle/`), and commit it. `bun run dev` and `bun run deploy` apply pending migrations with `wrangler d1 migrations apply`.

Every change has to pass five checks with no errors and no warnings:

```sh
bun run typecheck && bun run lint && bun run build && bun test && bunx react-doctor . --no-score
```

See [`guardrails.md`](./guardrails.md) for the rules that keep guest and caregiver content safe (coding agents: [`AGENTS.md`](./AGENTS.md)).

## Project layout

```
workers/
  app.ts                  Worker entry: guard → static assets → React Router
  guard.ts                access modes, /join, the Access check, static 403 pages, standard headers
  ip-gate.ts              home-network matching and the exact exemptions
drizzle/                  migrations (drizzle-kit), applied by wrangler
app/
  db/                     Drizzle schema (re-exports the *.sql.ts tables) and client
  routes.ts               route config
  routes/                 guide pages, /caregiver, /admin, /ask, photo routes
  content/schema.ts       zod schemas and limits for the guides (shared)
  content/canvas.ts       the assistant's block types (shared; the server resolves them)
  content/*.server.ts     the sample house, shown until the first save
  lib/settings.*          site settings: tables, reads (cached), writes, the caregiver PIN hash
  lib/admin-settings.server.ts   the Settings and setup-wizard posts
  lib/ip.ts               addresses and ranges (ipaddr.js)
  lib/stays.*             stays: table, signed links and stay cookies
  lib/ask/                the house assistant: knowledge, tools, canvas resolver, handler
  lib/assist/             the editor's assistant and the setup interview: structured edits applied to a draft
  lib/media.server.ts     photo uploads, the JPEG check, serving, clean-up
  lib/*-gate, session     PINs, sessions, rate limits, Turnstile, Access JWT
  components/ask/         the answer page, chat panel, dock and phone sheet
  components/admin/       setup wizard, interview, settings, the editor and its assistant, photos, stays, welcome sign
  components/ui/          shadcn/ui
test/                     bun test suites (access, stays, photos, assistant, sessions, rendering)
```

Built with React Router v7 (framework mode), Tailwind CSS v4, shadcn/ui, Drizzle on D1, the AI SDK with `workers-ai-provider`, react-hook-form and zod.

## License

[MIT](./LICENSE)
