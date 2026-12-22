# Access: who can open your guide

This page explains who can open your guide, how to set it up in `/admin`, how to check each part works, and what every blocked page means.

- [How it works](#how-it-works)
- [The modes](#the-modes)
- [Home networks](#home-networks)
- [Private links for stays](#private-links-for-stays)
- [The caregiver guide](#the-caregiver-guide)
- [Lock down /admin (recommended)](#lock-down-admin-recommended)
- [What each blocked page means](#what-each-blocked-page-means)
- [Changing things later](#changing-things-later)
- [Local development](#local-development)

## How it works

Every request passes two checks, in this order:

1. **Can you open the site at all?** Your access mode decides. This runs before anything else, the JS and CSS files included. If you fail it, you get a small static page with no app code and none of your content.
2. **Can you open this part?** The guest guide has no further lock. The caregiver guide needs its code. `/admin` needs the admin PIN, and optionally a Cloudflare Access login first.

```mermaid
flowchart TD
  R([Request]) --> S{Setup finished?}
  S -- no --> AD
  S -- yes --> M{Mode}
  M -- anyone --> IN
  M -- home network, or + private links --> IP{From one of your<br/>home networks?}
  IP -- yes --> IN
  IP -- no --> AD{/admin or a<br/>built static file?}
  AD -- yes --> ADMIN
  AD -- no --> ST{Private links on, and a cookie<br/>for a stay that's open now?}
  ST -- yes --> IN
  ST -- no --> BLOCK[/Static page:<br/>see the table below/]
  IN([Inside]) --> G[Guest guide: open]
  IN --> C[Caregiver guide: its code]
  IN --> ADMIN[/admin: Access login if set up, then admin PIN/]
```

The mode, the home networks and the caregiver guide are settings in the database, chosen in the setup wizard and changed any time under **Settings** in `/admin`. Changes reach every Cloudflare location within 30 seconds.

Two rules hold everywhere:

- **It fails closed.** Until setup is finished, nobody gets in. No home networks means nobody gets in from home. If the settings can't be read, the guide says it's unavailable instead of opening.
- **`/admin` is always reachable**, from anywhere and in every mode, so you can set up and edit while you're away. That's why the admin PIN has to be strong, and why [Lock down /admin](#lock-down-admin-recommended) exists.

## The modes

| Mode | Who gets in | Pick it if… |
| --- | --- | --- |
| **Home network only** (default) | Devices on your home networks | It's your home, and being on your Wi-Fi is the rule. |
| **Home network + private links** | Your home networks, plus anyone holding a private link for a stay that's on now | You rent the place out, or have house sitters who need it before they arrive. |
| **Anyone with the address** | Everyone | You want a public manual, and nothing in the guest guide is sensitive. |

In every mode, the caregiver guide and `/admin` keep their own codes.

**Check it:** from your phone on mobile data (Wi-Fi off), open the guide. In the two home-network modes you should see **Connect to our home Wi-Fi to view this guide** (or **Open the link from your host**). On your Wi-Fi it opens.

## Home networks

A home network is the public address your router uses on the internet: one IPv4 address, an IPv6 range, or both. The easiest way to add yours: open `/admin` **on your home Wi-Fi** and press **This is my home network** (in the wizard, or under Settings → Home networks).

- **IPv6** is added as its `/64` range, because home routers give every device its own address inside one `/64` and rotate them.
- **Mesh Wi-Fi and extenders** usually share one address, but some setups (a second internet line, a hotspot, a guest network on its own connection) don't. Open `/admin` from each one and add it, or use **Add another network or range** with the address from [whatismyipaddress.com](https://whatismyipaddress.com) and a name.
- **If your address changes** (many home connections get a new one now and then), the guide stops opening at home. Open `/admin` from home and press the button again.

**Check it:** Settings → Home networks shows **You're here** next to the network you're on.

## Private links for stays

In **Home network + private links** mode, each guest stay gets its own link. Open `/admin` → **Stays**, enter who's staying and the dates, and send them the link. It opens from the day before check-in to the day after check-out (UTC), works from anywhere during that window, and stops working the moment you revoke it.

Nothing secret is stored: the link is a signature over the stay's id (made with `SESSION_SECRET`), and opening it sets a cookie that's checked against the database on every request.

**Check it:** create a stay that starts today, open its link on your phone with Wi-Fi off. The guide opens. Revoke it in Stays and reload: **Open the link from your host**.

The welcome sign (`/admin` → Welcome sign) can carry a stay's link as its QR code.

## The caregiver guide

Turn it on in the wizard or under Settings → Caregiver guide and choose its code. Turning it off hides it completely (its routes answer 404 and the guide never mentions it); its content stays stored and comes back when you turn it on again.

The code is stored hashed (salted PBKDF2-SHA256). Changing it signs everyone out of the caregiver guide.

**Check it:** `/caregiver` asks for the code; the guest guide's sidebar shows **Caregiver guide** with a lock.

## Lock down /admin (recommended)

Both PIN forms already allow only 10 attempts per minute per address, and compare PINs in constant time. These two additions are optional. Use them if your guide uses private links or is public, or if your admin PIN is anything short of a long passphrase. They live in the deploy config, not in Settings, on purpose: someone who learns the admin PIN can't switch them off.

### Turnstile on the PIN forms

[Turnstile](https://developers.cloudflare.com/turnstile/) is Cloudflare's free bot check. With it on, every unlock attempt has to pass it before the PIN is even compared.

1. Cloudflare dashboard → **Turnstile** → **Add widget**. Add your hostname (and `<your-worker>.workers.dev` if you use it). Widget mode: **Managed**.
2. Put the **site key** in `wrangler.jsonc` (it's public) and the **secret key** in a secret:

   ```jsonc
   "vars": { "TURNSTILE_SITE_KEY": "0x4AAAA…" }
   ```

   ```sh
   bunx wrangler secret put TURNSTILE_SECRET_KEY
   bun run deploy
   ```

It only turns on when both keys are set. With it on, unlocking needs JavaScript.

**Check it:** Settings → Deploy-level protection shows it **On**, and the `/admin` and `/caregiver` PIN screens show the Turnstile check above **Unlock**.

### Cloudflare Access in front of /admin

[Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/applications/) puts a login in front of `/admin`, such as a one-time code sent to your email. Strangers never even see the PIN screen. It's free for up to 50 users.

1. Cloudflare dashboard → **Zero Trust** → **Access** → **Applications** → **Add an application** → **Self-hosted**.
2. Add a destination: your hostname, path `admin`.
3. Add a policy: **Allow**, **Include → Emails**, your address (and anyone else who edits the guide).
4. Save, then open the application's **Overview** and copy the **Application Audience (AUD) tag**.
5. Find your team name: it's the `<team>` in your team domain, `https://<team>.cloudflareaccess.com`, shown in the Zero Trust settings.
6. Tell the Worker about it, and deploy:

   ```jsonc
   "vars": { "ACCESS_TEAM_DOMAIN": "<team>", "ACCESS_AUD": "<the AUD tag>" }
   ```

The Worker checks the Access login itself, on every `/admin` request, from home too. So:

- Spelling tricks like `/ADMIN` or `/%61dmin` don't get around it.
- **The `workers.dev` URL can't get around it either.** If Access doesn't cover that hostname, `/admin` there shows "Sign in to manage this guide" and nothing else. Either add that hostname to the Access application, or set `"workers_dev": false` once your custom domain works.
- The admin PIN is still required after the Access login.

**Check it:** Settings → Deploy-level protection shows it **On**. In a private window, open `/admin`. You should see the Access login first, then the admin PIN screen.

## What each blocked page means

| You see | Why | Fix |
| --- | --- | --- |
| **This guide isn't set up yet** | Setup hasn't been finished. | Open `/admin` and finish the wizard. |
| **Connect to our home Wi-Fi to view this guide** | Home-network mode, and the request isn't from one of your home networks. | On your Wi-Fi, open `/admin` → Settings and press **This is my home network**. |
| **Open the link from your host** | Private-links mode, not from home, and this browser has no cookie for a stay that's on now. | Open the stay's link on this phone. If it was revoked or has ended, make a new stay. |
| **This link isn't active** | The link was revoked, removed or mistyped; the stay has ended; or `SESSION_SECRET` changed. | Check the stay in `/admin` → Stays and send its current link. |
| **Your stay hasn't started yet** | It's earlier than the day before check-in. | Wait, or change the dates. |
| **The guide is unavailable** | The settings couldn't be read: usually the database migrations haven't been applied. | Run `bun run db:migrate:remote` (or `bun run deploy`, which does it). |
| **Sign in to manage this guide** | Cloudflare Access is set up, and this request to `/admin` has no valid Access login. Common on the `workers.dev` URL. | Use the hostname Access covers, or add this one to the Access application. |
| `/caregiver` says **Not found** | The caregiver guide is off. | Turn it on in Settings. |
| **Editor not configured** | `ADMIN_PIN` or `SESSION_SECRET` isn't set. | Set both secrets. |
| **Too many tries. Wait a minute and try again.** | More than 10 PIN attempts in a minute from this address. | Wait a minute. |
| **Complete the check below, then try again.** | Turnstile is on and the check wasn't completed or failed. | Complete the check; make sure JavaScript is on. |

## Changing things later

| Change | What happens |
| --- | --- |
| Switch mode, add or remove a network | Settings in `/admin`. Live everywhere within 30 seconds. Stays and content are kept. |
| Change the caregiver code | Everyone signed in to the caregiver guide is signed out. |
| Change `ADMIN_PIN` | Everyone signed in to `/admin` is signed out. |
| Change `SESSION_SECRET` | Everyone is signed out of both areas, and every stay link stops working. Send new links from Stays. |
| Turn the caregiver guide off | It disappears. Its content stays in storage and comes back when you turn it on. |

## Local development

`bun run dev` migrates the local database and opens the access check, so every page works on `localhost`. To try the real check, put `DEV_BYPASS_IP_GATE=false` in `.dev.vars` and restart; `/admin` → Settings shows the address your browser comes from (`127.0.0.1` locally) for **This is my home network**. Production builds ignore `DEV_BYPASS_IP_GATE` entirely.

Note that with the check on in dev, `/admin` itself loads without styles until you're allowed in: Vite serves CSS and JS from paths the check covers. Production is fine.
