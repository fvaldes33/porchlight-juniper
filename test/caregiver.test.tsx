import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { defaultCaregiverGuide } from "../app/content/caregiver.server";
import { defaultGuestGuide } from "../app/content/guest.server";
import { AppShell } from "../app/components/app-shell";
import { CaregiverLock } from "../app/components/caregiver-lock";
import {
  INCORRECT_CODE,
  NOT_CONFIGURED_MESSAGE,
  caregiverAction,
  caregiverLayoutLoader,
  caregiverOverviewLoader,
  caregiverSectionLoader,
  type CaregiverEnv,
} from "../app/lib/caregiver.server";
import { OBJECT_KEYS } from "../app/lib/content-store.server";
import { SESSION_MAX_AGE_SECONDS, createSessionToken } from "../app/lib/session.server";
import {
  DISTINCTIVE_CAREGIVER_STRINGS,
  ORIGIN,
  baseEnv,
  caregiverLeaks,
  cookiePair,
  fakeBucket,
  get,
  isData,
  keys,
  postCaregiver,
  postForm,
  settle,
  statusOf,
} from "./helpers";

function envWith(bucket = fakeBucket().bucket): CaregiverEnv {
  return { ...baseEnv, CONTENT_BUCKET: bucket };
}

const act = (request: Request, env: CaregiverEnv = envWith()) => settle(() => caregiverAction(request, env));

async function unlockedCookie(): Promise<string> {
  const res = await act(postCaregiver({ intent: "unlock", pin: keys.pin }));
  if (!(res instanceof Response)) throw new Error("expected redirect");
  return cookiePair(res.headers.get("Set-Cookie"));
}

/** Every caregiver loader for a given cookie: layout, overview, a real section, a fake section. */
async function loadAll(cookie: string | undefined, env: CaregiverEnv = envWith()) {
  return Promise.all([
    settle(() => caregiverLayoutLoader(get("/caregiver", cookie), env)),
    settle(() => caregiverOverviewLoader(get("/caregiver", cookie), env)),
    settle(() => caregiverSectionLoader(get("/caregiver/section/kids", cookie), env, "kids")),
    settle(() => caregiverSectionLoader(get("/caregiver/section/nope", cookie), env, "nope")),
  ]);
}

describe("caregiver loaders (layout, overview, section)", () => {
  test("no cookie -> { unlocked: false } with zero caregiver content, and the store is never read", async () => {
    let reads = 0;
    const { bucket } = fakeBucket();
    const counting = { ...bucket, get: (async (k: string) => (reads++, bucket.get(k))) as typeof bucket.get };
    for (const result of await loadAll(undefined, envWith(counting))) {
      expect(result).toEqual({ unlocked: false });
      expect(caregiverLeaks(JSON.stringify(result))).toEqual([]);
    }
    expect(reads).toBe(0);
  });

  test("valid cookie -> content (titles in layout, summaries in overview, one section per page)", async () => {
    const [layout, overview, section, missing] = await loadAll(await unlockedCookie());
    expect(layout).toEqual({
      unlocked: true,
      nav: {
        title: defaultCaregiverGuide.title,
        sections: defaultCaregiverGuide.sections.map(({ id, title, icon }) => ({ id, title, icon })),
      },
    });
    // The layout (sidebar) never gets bodies or phone numbers.
    expect(JSON.stringify(layout)).not.toContain("555-0142");

    expect(overview).toMatchObject({ unlocked: true, guide: { emergencyAddress: defaultCaregiverGuide.emergencyAddress } });
    expect(JSON.stringify(overview)).not.toContain("EpiPen Jr");

    expect(section).toMatchObject({ unlocked: true, section: { id: "kids" }, prev: { id: "emergency-contacts" }, next: { id: "pets" } });
    expect(JSON.stringify(section)).toContain("EpiPen Jr");

    expect(statusOf(missing)).toBe(404);
  });

  test("content comes from the R2 store once saved", async () => {
    const custom = { ...structuredClone(defaultCaregiverGuide), title: "Grandma's Notes" };
    const { bucket } = fakeBucket({ [OBJECT_KEYS.caregiver]: JSON.stringify(custom) });
    const [layout] = await loadAll(await unlockedCookie(), envWith(bucket));
    expect(layout).toMatchObject({ unlocked: true, nav: { title: "Grandma's Notes" } });
  });

  test("tampered, garbage, foreign-secret, old-PIN, expired and admin-scoped cookies -> locked", async () => {
    const pair = await unlockedCookie();
    const [scope, exp, sig] = pair.slice("cg_session=".length).split(".") as [string, string, string];
    const flipped = sig.slice(0, -1) + (sig.endsWith("A") ? "B" : "A");
    const cookies = [
      `cg_session=${scope}.${exp}.${flipped}`,
      `cg_session=${scope}.${Number(exp) + 1000}.${sig}`,
      "cg_session=garbage",
      "cg_session=",
      `cg_session=${await createSessionToken("caregiver", { ...keys, secret: "some-other-secret-value-xxxxxxxxxx" })}`,
      `cg_session=${await createSessionToken("caregiver", { ...keys, pin: "9999" })}`,
      `cg_session=${await createSessionToken("caregiver", keys, Date.now() - (SESSION_MAX_AGE_SECONDS * 1000 + 1000))}`,
      `other=${scope}.${exp}.${sig}`,
    ];
    for (const cookie of cookies) {
      for (const result of await loadAll(cookie)) expect(result).toEqual({ unlocked: false });
    }
  });

  test("no CAREGIVER_PIN -> the caregiver guide doesn't exist: 404 (loaders and action), no content", async () => {
    const cookie = await unlockedCookie();
    for (const env of [
      { ...envWith(), CAREGIVER_PIN: undefined },
      { ...envWith(), CAREGIVER_PIN: "" },
      { ...envWith(), CAREGIVER_PIN: "   " },
    ] as CaregiverEnv[]) {
      for (const result of await loadAll(cookie, env)) {
        expect(statusOf(result)).toBe(404);
        expect(caregiverLeaks(JSON.stringify(result))).toEqual([]);
      }
      for (const fields of [{ intent: "unlock", pin: keys.pin }, { intent: "lock" }] as Record<string, string>[]) {
        expect(statusOf(await act(postCaregiver(fields), env))).toBe(404);
      }
    }
  });

  test("a PIN but missing/blank SESSION_SECRET -> 503 (loaders and action), fail closed", async () => {
    const cookie = await unlockedCookie();
    for (const env of [
      { ...envWith(), SESSION_SECRET: undefined },
      { ...envWith(), SESSION_SECRET: "   " },
    ] as CaregiverEnv[]) {
      for (const result of await loadAll(cookie, env)) {
        expect(statusOf(result)).toBe(503);
        expect(isData(result) && result.data).toBe(NOT_CONFIGURED_MESSAGE);
      }
      for (const fields of [{ intent: "unlock", pin: keys.pin }, { intent: "lock" }] as Record<string, string>[]) {
        expect(statusOf(await act(postCaregiver(fields), env))).toBe(503);
      }
    }
  });
});

describe("caregiver action: unlock", () => {
  test("correct PIN -> 303 /caregiver with the signed HttpOnly cookie (+Secure on https)", async () => {
    const res = await act(postCaregiver({ intent: "unlock", pin: keys.pin }));
    if (!(res instanceof Response)) throw new Error("expected a redirect Response");
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/caregiver");
    const setCookie = res.headers.get("Set-Cookie") ?? "";
    expect(setCookie).toMatch(/^cg_session=caregiver\.\d+\.[A-Za-z0-9_-]{43}; /);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Path=/caregiver");
    expect(setCookie).toContain(`Max-Age=${SESSION_MAX_AGE_SECONDS}`);
    expect(setCookie).toContain("; Secure");
  });

  test("returns to a caregiver section via `next` (only safe caregiver paths)", async () => {
    const ok = await act(postForm("/caregiver/section/kids", { intent: "unlock", pin: keys.pin, next: "/caregiver/section/kids" }));
    expect(ok instanceof Response && ok.headers.get("Location")).toBe("/caregiver/section/kids");
    for (const next of ["https://evil.example/", "//evil.example", "/admin", "/caregiver/../admin", "/caregiver/section/a b"]) {
      const res = await act(postCaregiver({ intent: "unlock", pin: keys.pin, next }));
      expect(res instanceof Response && res.headers.get("Location")).toBe("/caregiver");
    }
  });

  test("PIN surrounding whitespace is ignored; intent defaults to unlock", async () => {
    const res = await act(postCaregiver({ pin: ` ${keys.pin} ` }));
    expect(statusOf(res)).toBe(303);
  });

  test("cookie omits Secure on plain http (local dev)", async () => {
    const res = await act(postCaregiver({ intent: "unlock", pin: keys.pin }, { base: "http://localhost:5173" }));
    if (!(res instanceof Response)) throw new Error("expected a redirect Response");
    expect(res.headers.get("Set-Cookie")).not.toContain("Secure");
  });

  test("wrong, empty, overlong, admin, or non-form PIN -> 401 'Incorrect code', no cookie", async () => {
    const requests = [
      postCaregiver({ intent: "unlock", pin: "0000" }),
      postCaregiver({ intent: "unlock", pin: "" }),
      postCaregiver({ intent: "unlock" }),
      postCaregiver({ intent: "unlock", pin: baseEnv.ADMIN_PIN }),
      postCaregiver({ intent: "unlock", pin: keys.pin + "0".repeat(64) }),
      new Request(`${ORIGIN}/caregiver`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ intent: "unlock", pin: keys.pin }),
      }),
    ];
    for (const request of requests) {
      const res = await act(request);
      expect(res instanceof Response).toBe(false);
      expect(statusOf(res)).toBe(401);
      expect(isData(res) && res.data).toEqual({ error: INCORRECT_CODE });
      expect(new Headers(isData(res) ? res.init?.headers : undefined).get("Set-Cookie")).toBeNull();
    }
  });

  test("unknown intent -> 400", async () => {
    expect(statusOf(await act(postCaregiver({ intent: "explode", pin: keys.pin })))).toBe(400);
  });
});

describe("caregiver action: lock", () => {
  test("clears the cookie (same Path, Max-Age=0) and 303s to /", async () => {
    const res = await act(postCaregiver({ intent: "lock" }, { cookie: await unlockedCookie() }));
    if (!(res instanceof Response)) throw new Error("expected a redirect Response");
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/");
    const setCookie = res.headers.get("Set-Cookie") ?? "";
    expect(setCookie).toMatch(/^cg_session=;/);
    expect(setCookie).toContain("Max-Age=0");
    expect(setCookie).toContain("Path=/caregiver");
    expect(setCookie).toContain("HttpOnly");
  });
});

describe("cross-site POSTs", () => {
  test("rejected with 403 (unlock and lock); same-origin and Origin-less POSTs work", async () => {
    for (const fields of [{ intent: "unlock", pin: keys.pin }, { intent: "lock" }] as Record<string, string>[]) {
      for (const extra of [{ origin: "https://evil.example" }, { origin: "null" }, { secFetchSite: "cross-site" }]) {
        const cross = await act(postCaregiver(fields, extra));
        expect(cross instanceof Response).toBe(false);
        expect(statusOf(cross)).toBe(403);
      }
      expect(statusOf(await act(postCaregiver(fields, { origin: ORIGIN, secFetchSite: "same-origin" })))).toBe(303);
    }
    expect(statusOf(await act(postCaregiver({ intent: "unlock", pin: keys.pin })))).toBe(303);
  });
});

describe("locked caregiver pages render zero caregiver strings", () => {
  const guestNav = { title: defaultGuestGuide.title, sections: defaultGuestGuide.sections.map(({ id, title, icon }) => ({ id, title, icon })) };

  for (const path of ["/caregiver", "/caregiver/section/kids", "/caregiver/section/does-not-exist"]) {
    test(`${path}: sidebar + lock screen`, () => {
      const html = renderToStaticMarkup(
        <MemoryRouter initialEntries={[path]}>
          <AppShell guest={guestNav} caregiver={{ state: "locked" }} crumbs={[{ label: "Caregiver" }, { label: "Locked" }]}>
            <CaregiverLock error={INCORRECT_CODE} action={path} next={path === "/caregiver" ? undefined : path} />
          </AppShell>
        </MemoryRouter>,
      );
      expect(html).toContain('name="pin"');
      expect(html).toContain("Incorrect code");
      expect(html).toMatch(/<form[^>]*method="post"/);
      expect(html).toContain('href="/caregiver"');
      expect(caregiverLeaks(html)).toEqual([]);
      for (const s of DISTINCTIVE_CAREGIVER_STRINGS) expect(html).not.toContain(s);
    });
  }

  test("the unlocked sidebar does list caregiver sections (sanity check for the test above)", () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={["/caregiver"]}>
        <AppShell
          guest={guestNav}
          caregiver={{ state: "unlocked", title: "Caregiver Guide", sections: defaultCaregiverGuide.sections.map(({ id, title, icon }) => ({ id, title, icon })) }}
          crumbs={[{ label: "Caregiver" }]}
        >
          <p>page</p>
        </AppShell>
      </MemoryRouter>,
    );
    expect(html).toContain("Emergency Contacts");
    expect(html).toContain('href="/caregiver/section/house-shutoffs"');
    expect(html).toContain('name="intent" value="lock"');
  });
});
