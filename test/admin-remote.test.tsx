/**
 * /admin away from home: the IP gate lets ONLY the exact admin paths and the
 * built static files through off-network. ADMIN_PIN still guards /admin, and
 * every guest/caregiver path stays Wi-Fi only.
 */
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, RouterContextProvider } from "react-router";
import { defaultCaregiverGuide } from "../app/content/caregiver.server";
import { defaultGuestGuide } from "../app/content/guest.server";
import { OBJECT_KEYS } from "../app/lib/content-store.server";
import { cloudflareContext } from "../app/lib/cloudflare.server";
import Admin, { action as adminRouteAction, loader as adminRouteLoader } from "../app/routes/admin";
import { FORBIDDEN_TITLE, guardedFetch, type AssetsBinding } from "../workers/guard";
import { ipGateExemption } from "../workers/ip-gate";
import {
  HOME_IPV4,
  ORIGIN,
  baseEnv,
  caregiverLeaks,
  cookiePair,
  fakeBucket,
  guestLeaks,
  postAdmin,
  req,
  settle,
  statusOf,
} from "./helpers";

const OFF_NETWORK_IPS = [null, "198.51.100.7", "2001:db8:ffff::1", "not-an-ip"] as const;

const EXEMPT_ADMIN: [string, string][] = [
  ["/admin", "GET"],
  ["/admin", "HEAD"],
  ["/admin", "POST"],
  ["/admin/", "GET"],
  ["/admin/", "POST"],
  ["/admin.data", "GET"],
  ["/admin?tab=caregiver", "GET"],
  ["/admin?saved=1", "GET"],
  // Photo previews for the editor (the loader still requires the admin session).
  ["/admin/media/img_0123456789abcdef", "GET"],
  ["/admin/media/img_0123456789abcdef", "HEAD"],
  ["/admin/assist", "POST"],
];

const EXEMPT_STATIC: [string, string][] = [
  ["/assets/entry.client-iaSmxCP_.js", "GET"],
  ["/assets/root-By_IX8E-.css", "GET"],
  ["/assets/geist-latin-wght-normal-BgDaEnEv.woff2", "GET"],
  ["/assets/manifest-4e4a17c0.js", "HEAD"],
  ["/favicon.svg", "GET"],
  ["/favicon.ico", "GET"],
  ["/favicon-32x32.png", "HEAD"],
];

const GUIDE_PATHS = [
  "/",
  "/_.data",
  "/_root.data",
  "/section/kitchen-coffee",
  "/section/kitchen-coffee.data",
  "/section/kitchen-coffee/_.data",
  "/caregiver",
  "/caregiver/",
  "/caregiver.data",
  "/caregiver/_.data",
  "/caregiver/section/kids",
  "/caregiver/section/kids.data",
  "/caregiver/section/house-shutoffs",
  "/__manifest?paths=/,/caregiver&version=abc",
  "/nope",
  "/nope.data",
  "/@vite/client",
  "/@id/__x00__virtual:react-router/hmr-runtime",
  "/node_modules/.vite/deps/react.js",
  "/__vite_ping",
];

const PATH_TRICKS = [
  "/admin/../caregiver",
  "/admin/%2e%2e/caregiver",
  "/admin/%2E%2E/caregiver",
  "/admin/.%2e/caregiver",
  "/admin/..%2fcaregiver",
  "/admin/..%2Fcaregiver",
  "/admin%2F..%2Fcaregiver",
  "/admin%2f",
  "/admin%2F..",
  "/admin/..",
  "/%61dmin",
  "/admin%00",
  "/admin;x",
  "/admin%3B",
  "//admin",
  "///admin",
  "/Admin",
  "/ADMIN",
  "/admin.DATA",
  "/Admin.data",
  "/adminx",
  "/administrator",
  "/admin-old",
  "/admin.data/x",
  "/admin.data/",
  "/admin/x",
  "/admin/section/kids",
  "/admin//",
  "/admin/_.data",
  "/admin.json",
  "/caregiver/admin",
  "/x/admin",
  "/assets/../caregiver",
  "/assets/%2e%2e/caregiver",
  "/assets/..%2fcaregiver",
  "/assets/..%2Fcaregiver.data",
  "/assets/x/../../caregiver",
  "/assets/",
  "/assets",
  "/assets/.hidden",
  "/assets/sub/dir.js",
  "/assets//x.js",
  "/assets/x.js/",
  "/assets/x%2Ejs",
  "/Assets/x.js",
  "/favicon",
  "/favicon.svg/x",
  "/favicon.svg.data",
  "/favicon.html",
  "/favicon/../caregiver",
  "/favicon.svg/../caregiver",
  "/section/../admin/../caregiver",
  "/admin/media",
  "/admin/media/",
  "/admin/media/img_short",
  "/admin/media/img_0123456789abcdef0",
  "/admin/media/img_0123456789ABCDEF",
  "/admin/media/new_0123456789abcdef",
  "/admin/media/img_0123456789abcdef/x",
  "/admin/media/img_0123456789abcdef.data",
  "/admin/media/../../caregiver",
  "/admin/media/%2e%2e/caregiver",
  "/media/img_0123456789abcdef",
  "/caregiver/media/img_0123456789abcdef",
];

function fakeAssets(files: Record<string, string>) {
  const seen: string[] = [];
  const binding: AssetsBinding = {
    async fetch(request) {
      const { pathname } = new URL(request.url);
      seen.push(pathname);
      const body = files[pathname];
      return body === undefined ? new Response("missing", { status: 404 }) : new Response(body);
    },
  };
  return { binding, seen };
}

/** The guard with a stub "React Router" behind it that records every call. */
async function stubCall(request: Request, env: typeof baseEnv = baseEnv, { dev = false } = {}) {
  const { binding, seen } = fakeAssets(
    Object.fromEntries(EXEMPT_STATIC.map(([p]) => [new URL(p, ORIGIN).pathname, `file:${p}`])),
  );
  const appSeen: string[] = [];
  const res = await guardedFetch(
    request,
    env,
    async (r) => {
      appSeen.push(new URL(r.url).pathname);
      return new Response(`app:${new URL(r.url).pathname}`);
    },
    { assets: binding, dev },
  );
  return { res, appSeen, assetSeen: seen };
}

/** A request whose `url` is passed through verbatim (as a raw edge request might be). */
function rawRequest(url: string, ip: string | null = null): Request {
  const headers = new Headers();
  if (ip) headers.set("CF-Connecting-IP", ip);
  return { url, method: "GET", headers } as unknown as Request;
}

describe("ipGateExemption", () => {
  test("exact admin paths with allowed methods -> admin", () => {
    for (const [path, method] of EXEMPT_ADMIN) {
      expect(ipGateExemption(req(path, { method }))).toBe("admin");
    }
  });

  test("built static files (GET/HEAD) -> static", () => {
    for (const [path, method] of EXEMPT_STATIC) {
      expect(ipGateExemption(req(path, { method }))).toBe("static");
    }
  });

  test("everything else -> null", () => {
    for (const path of [...GUIDE_PATHS, ...PATH_TRICKS]) {
      expect({ path, exemption: ipGateExemption(req(path)) }).toEqual({ path, exemption: null });
    }
    for (const [path, method] of [
      ["/admin.data", "POST"],
      ["/admin", "PUT"],
      ["/admin", "DELETE"],
      ["/assets/x.js", "POST"],
      ["/favicon.svg", "PUT"],
      ["/admin/media/img_0123456789abcdef", "POST"],
      ["/admin/assist", "GET"],
    ] as const) {
      expect(ipGateExemption(req(path, { method }))).toBeNull();
    }
  });

  test("non-canonical raw URLs never earn an exemption", () => {
    for (const url of [
      `${ORIGIN}/x/../admin`,
      `${ORIGIN}/admin/./`,
      `${ORIGIN}/admin/.`,
      `${ORIGIN}/%2e%2e/admin`,
      `${ORIGIN}\\admin`,
      `${ORIGIN}/assets/./x.js`,
      `${ORIGIN}/assets/x/../y.js`,
      `${ORIGIN}/admin/../caregiver`,
      "HTTPS://HOME.EXAMPLE.TEST/admin",
      "https://home.example.test:443/admin",
      "not a url",
    ]) {
      expect({ url, exemption: ipGateExemption(rawRequest(url)) }).toEqual({ url, exemption: null });
    }
    // Sanity: the canonical form of the same thing is exempt.
    expect(ipGateExemption(rawRequest(`${ORIGIN}/admin`))).toBe("admin");
  });
});

describe("IP gate off-network (no/wrong CF-Connecting-IP, bypass off)", () => {
  test("/admin, /admin/, /admin.data reach React Router (not 403)", async () => {
    for (const ip of OFF_NETWORK_IPS) {
      for (const [path, method] of EXEMPT_ADMIN) {
        const { res, appSeen, assetSeen } = await stubCall(req(path, { method, ip }));
        expect({ ip, path, method, status: res.status }).toEqual({ ip, path, method, status: 200 });
        expect(appSeen).toEqual([new URL(path, ORIGIN).pathname]);
        expect(assetSeen).toEqual([]);
        expect(res.headers.get("Cache-Control")).toBe("no-store");
        expect(res.headers.get("Referrer-Policy")).toBe("same-origin");
      }
    }
  });

  test("/assets/* and /favicon* are served from ASSETS only, never React Router", async () => {
    for (const ip of OFF_NETWORK_IPS) {
      for (const [path, method] of EXEMPT_STATIC) {
        const { res, appSeen, assetSeen } = await stubCall(req(path, { method, ip }));
        expect({ ip, path, status: res.status }).toEqual({ ip, path, status: 200 });
        expect(await res.text()).toBe(method === "HEAD" ? "" : `file:${path}`);
        expect(appSeen).toEqual([]);
        expect(assetSeen).toEqual([path]);
        expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
        expect(res.headers.get("Cache-Control")).toBe("no-store");
        expect(res.headers.get("X-Frame-Options")).toBe("DENY");
      }
    }
  });

  test("a missing static file is a plain 404 that does not fall through to React Router", async () => {
    const { res, appSeen } = await stubCall(req("/assets/does-not-exist-123.js", { ip: null }));
    expect(res.status).toBe(404);
    expect(appSeen).toEqual([]);
    expect(await res.text()).not.toContain("<script");

    // Without an ASSETS binding at all: still 404, never React Router.
    let appCalls = 0;
    const res2 = await guardedFetch(req("/favicon.svg", { ip: null }), baseEnv, async () => {
      appCalls++;
      return new Response("app");
    });
    expect(res2.status).toBe(404);
    expect(appCalls).toBe(0);
  });

  test("guest and caregiver paths, other .data routes, /__manifest and Vite URLs stay 403", async () => {
    for (const ip of OFF_NETWORK_IPS) {
      for (const path of GUIDE_PATHS) {
        for (const method of ["GET", "HEAD", "POST"]) {
          const { res, appSeen, assetSeen } = await stubCall(req(path, { method, ip }));
          expect({ ip, path, method, status: res.status }).toEqual({ ip, path, method, status: 403 });
          expect(appSeen).toEqual([]);
          expect(assetSeen).toEqual([]);
          if (method === "GET") expect(await res.text()).toContain(FORBIDDEN_TITLE);
        }
      }
    }
  });

  test("path-normalization tricks get 403 and reach nothing", async () => {
    for (const ip of OFF_NETWORK_IPS) {
      for (const path of PATH_TRICKS) {
        const { res, appSeen, assetSeen } = await stubCall(req(path, { ip }));
        expect({ ip, path, status: res.status }).toEqual({ ip, path, status: 403 });
        expect(appSeen).toEqual([]);
        expect(assetSeen).toEqual([]);
      }
    }
    // Raw (non-canonical) URLs, as they might arrive before any normalization.
    for (const url of [`${ORIGIN}/x/../admin`, `${ORIGIN}/admin/../caregiver`, `${ORIGIN}/assets/../caregiver`]) {
      const { res, appSeen } = await stubCall(rawRequest(url, "198.51.100.7"));
      expect(res.status).toBe(403);
      expect(appSeen).toEqual([]);
    }
  });

  test("ALLOWED_IPS unset still fails closed for guide paths; admin exemption is path-based only", async () => {
    const env = { ...baseEnv, ALLOWED_IPS: undefined as unknown as string };
    expect((await stubCall(req("/", { ip: HOME_IPV4 }), env)).res.status).toBe(403);
    expect((await stubCall(req("/caregiver", { ip: HOME_IPV4 }), env)).res.status).toBe(403);
    expect((await stubCall(req("/admin", { ip: HOME_IPV4 }), env)).res.status).toBe(200);
  });
});

describe("IP gate on-network: unchanged", () => {
  test("every path reaches the normal handler (assets included, via serveAssetOr as before)", async () => {
    for (const path of [
      ...GUIDE_PATHS,
      ...EXEMPT_ADMIN.map(([p]) => p),
      ...EXEMPT_STATIC.map(([p]) => p),
      "/assets/does-not-exist-123.js",
    ]) {
      const { res, appSeen, assetSeen } = await stubCall(req(path, { ip: HOME_IPV4 }));
      expect({ path, status: res.status }).toEqual({ path, status: 200 });
      expect(appSeen).toEqual([new URL(path, ORIGIN).pathname]);
      expect(assetSeen).toEqual([]);
    }
  });

  test("dev builds still let everything through to the normal handler", async () => {
    for (const path of ["/", "/caregiver", "/admin", "/assets/entry.client-iaSmxCP_.js"]) {
      const { res, appSeen } = await stubCall(req(path, { ip: null }), baseEnv, { dev: true });
      expect(res.status).toBe(200);
      expect(appSeen).toEqual([new URL(path, ORIGIN).pathname]);
    }
  });
});

/** A form POST to /admin from off the home network. */
function offNetworkPost(fields: Record<string, string>, extra: Parameters<typeof postAdmin>[1] = {}): Request {
  const r = postAdmin(fields, { origin: ORIGIN, ...extra });
  r.headers.set("CF-Connecting-IP", "198.51.100.7");
  return r;
}

function setupAdmin() {
  const fake = fakeBucket();
  const env = { ...baseEnv, CONTENT_BUCKET: fake.bucket };
  const context = new RouterContextProvider(
    new Map([[cloudflareContext, { env: env as unknown as Env, ctx: {} as ExecutionContext }]]),
  );
  type LoaderArgs = Parameters<typeof adminRouteLoader>[0];
  type ActionArgs = Parameters<typeof adminRouteAction>[0];
  type AdminProps = Parameters<typeof Admin>[0];

  const render = (loaderData: AdminProps["loaderData"], actionData?: AdminProps["actionData"]) =>
    renderToStaticMarkup(
      <MemoryRouter initialEntries={["/admin"]}>
        <Admin {...({ loaderData, actionData, params: {}, matches: [] } as unknown as AdminProps)} />
      </MemoryRouter>,
    );

  // A tiny stand-in for React Router's request handler, for /admin only.
  const app = async (request: Request): Promise<Response> => {
    const { pathname } = new URL(request.url);
    if (request.method === "POST") {
      const result = await settle(() => adminRouteAction({ request, context, params: {} } as unknown as ActionArgs));
      if (result instanceof Response) return result;
      const actionData = (result && typeof result === "object" && "data" in result ? result.data : result) as AdminProps["actionData"];
      const loaderData = await adminRouteLoader({ request, context, params: {} } as unknown as LoaderArgs);
      const status = statusOf(result) ?? 200;
      return new Response(render(loaderData, actionData), { status, headers: { "Content-Type": "text/html" } });
    }
    const loaderData = await adminRouteLoader({ request, context, params: {} } as unknown as LoaderArgs);
    if (pathname === "/admin.data") return Response.json(loaderData);
    return new Response(render(loaderData), { headers: { "Content-Type": "text/html" } });
  };

  const call = (request: Request) => guardedFetch(request, env, app);
  return { ...fake, env, call };
}

describe("/admin off-network through the gate (real route loader, action and component)", () => {
  test("locked /admin and /admin/ show only the PIN lock screen, with 0 guest/caregiver content", async () => {
    const { call } = setupAdmin();
    for (const ip of OFF_NETWORK_IPS) {
      for (const path of ["/admin", "/admin/", "/admin?tab=caregiver"]) {
        const res = await call(req(path, { ip }));
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(html).toContain('name="pin"');
        expect(html).toContain("Admin PIN");
        expect(html).toMatch(/<form[^>]*method="post"[^>]*action="\/admin"|<form[^>]*action="\/admin"[^>]*method="post"/);
        expect(caregiverLeaks(html)).toEqual([]);
        expect(guestLeaks(html)).toEqual([]);
      }
    }
  });

  test("locked /admin.data -> { unlocked: false } and no guide content", async () => {
    const { call } = setupAdmin();
    const res = await call(req("/admin.data", { ip: "198.51.100.7" }));
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(JSON.parse(body)).toMatchObject({ unlocked: false });
    expect(caregiverLeaks(body)).toEqual([]);
    expect(guestLeaks(body)).toEqual([]);
  });

  test("a caregiver cookie does not unlock /admin off-network", async () => {
    const { call } = setupAdmin();
    const res = await call(req("/admin", { ip: null, headers: { Cookie: "cg_session=anything" } }));
    const html = await res.text();
    expect(html).toContain('name="pin"');
    expect(guestLeaks(html)).toEqual([]);
  });

  test("wrong PIN -> 401 lock screen; ADMIN_PIN unlock -> 303 + admin cookie; save -> R2; lock -> cleared", async () => {
    const { call, store, puts } = setupAdmin();

    const wrong = await call(offNetworkPost({ intent: "unlock", pin: "0000" }));
    expect(wrong.status).toBe(401);
    const wrongHtml = await wrong.text();
    expect(wrongHtml).toContain('name="pin"');
    expect(guestLeaks(wrongHtml)).toEqual([]);
    expect(caregiverLeaks(wrongHtml)).toEqual([]);

    const unlock = await call(offNetworkPost({ intent: "unlock", pin: baseEnv.ADMIN_PIN }));
    expect(unlock.status).toBe(303);
    expect(unlock.headers.get("Location")).toBe("/admin");
    const setCookie = unlock.headers.get("Set-Cookie") ?? "";
    expect(setCookie).toContain("Path=/admin");
    expect(setCookie).toContain("HttpOnly");
    const cookie = cookiePair(setCookie, "admin_session");
    expect(cookie).toMatch(/^admin_session=.+/);

    const unlocked = await call(req("/admin", { ip: null, headers: { Cookie: cookie } }));
    expect(unlocked.status).toBe(200);
    expect(await unlocked.text()).toContain(defaultGuestGuide.title);

    const edited = { ...defaultGuestGuide, title: "Edited away from home" };
    const save = await call(
      offNetworkPost({ intent: "save", payload: JSON.stringify({ guest: edited, caregiver: defaultCaregiverGuide }) }, { cookie }),
    );
    expect(save.status).toBe(303);
    expect(save.headers.get("Location")).toStartWith("/admin?saved=1");
    expect(puts).toContain(OBJECT_KEYS.guest);
    expect(JSON.parse(String(store.get(OBJECT_KEYS.guest) ?? "{}")).title).toBe("Edited away from home");

    const lock = await call(offNetworkPost({ intent: "lock" }, { cookie }));
    expect(lock.status).toBe(303);
    expect(lock.headers.get("Set-Cookie") ?? "").toMatch(/admin_session=;.*Max-Age=0/i);
  });

  test("off-network unlock never opens guest or caregiver pages", async () => {
    const { call } = setupAdmin();
    const unlock = await call(offNetworkPost({ intent: "unlock", pin: baseEnv.ADMIN_PIN }));
    const cookie = cookiePair(unlock.headers.get("Set-Cookie"), "admin_session");
    for (const path of ["/", "/caregiver", "/caregiver.data", "/section/kitchen-coffee"]) {
      const res = await call(req(path, { ip: "198.51.100.7", headers: { Cookie: cookie } }));
      expect(res.status).toBe(403);
    }
  });
});
