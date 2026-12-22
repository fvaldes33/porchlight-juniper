/**
 * Site settings in D1: the schema's constraints, the import of the old
 * variables, the caregiver PIN hash, home networks, the /admin settings and
 * setup posts, and what the guard does before and after setup.
 */
import { describe, expect, test } from "bun:test";

import { database } from "../app/db/index.server";
import { settings as settingsTable } from "../app/db/schema";
import { adminAction, adminLoader, type AdminEnv } from "../app/lib/admin.server";
import { assistantModel } from "../app/lib/ask/ask.server";
import { caregiverAction, isCaregiverUnlocked } from "../app/lib/caregiver.server";
import { readGuide } from "../app/lib/content-store.server";
import {
  addNetwork,
  hasEnvConfig,
  hashPin,
  importEnvSettings,
  loadSettings,
  pinFingerprint,
  saveSettings,
  verifyPin,
} from "../app/lib/settings.server";
import { SETUP_TITLE, guardedFetch } from "../workers/guard";
import { freshDb } from "./d1";
import { HOME_IPV4, ORIGIN, adminKeys, baseEnv, cookiePair, fakeBucket, get, postAdmin, postCaregiver, req, settle, statusOf } from "./helpers";

const STRANGER = "198.51.100.7";

/** A site with a database and no old variables: a fresh deploy. */
async function freshSite(extra: Partial<AdminEnv> = {}) {
  const db = await freshDb();
  const env: AdminEnv = {
    ADMIN_PIN: baseEnv.ADMIN_PIN,
    SESSION_SECRET: baseEnv.SESSION_SECRET,
    CONTENT_BUCKET: fakeBucket().bucket,
    DB: db,
    ...extra,
  };
  const unlock = await settle(() => adminAction(postAdmin({ intent: "unlock", pin: adminKeys.pin }), env));
  if (!(unlock instanceof Response)) throw new Error("expected redirect");
  const cookie = cookiePair(unlock.headers.get("Set-Cookie"), "admin_session");
  const post = async (fields: Record<string, string>, ip = HOME_IPV4) => {
    const request = postAdmin(fields, { origin: ORIGIN, cookie });
    request.headers.set("CF-Connecting-IP", ip);
    return settle(() => adminAction(request, env));
  };
  const load = async (ip = HOME_IPV4) => {
    const request = get("/admin", cookie);
    request.headers.set("CF-Connecting-IP", ip);
    const loaded = await adminLoader(request, env);
    if (!loaded.unlocked) throw new Error("expected unlocked");
    return loaded;
  };
  const visit = async (ip: string | null, path = "/") => {
    const response = await guardedFetch(req(path, { ip }), env, async () => new Response("app"));
    return response;
  };
  return { db, env, cookie, post, load, visit };
}

const locationOf = (res: unknown) => (res instanceof Response ? res.headers.get("Location") : null);

describe("schema", () => {
  test("one settings row only, known modes only, and a PIN is all three columns or none", async () => {
    const db = database(await freshDb());
    const row = { id: 1, updatedAt: 0 };
    await db.insert(settingsTable).values(row);
    const second = db.insert(settingsTable).values({ ...row, id: 2 }).run();
    await expect(second).rejects.toThrow();
    const badMode = db.update(settingsTable).set({ accessMode: "everyone" as never }).run();
    await expect(badMode).rejects.toThrow();
    const halfPin = db.update(settingsTable).set({ caregiverPinHash: "x" }).run();
    await expect(halfPin).rejects.toThrow();
  });
});

describe("the old variables", () => {
  test("count as configured only when they actually configure something", () => {
    expect(hasEnvConfig({})).toBe(false);
    expect(hasEnvConfig({ ACCESS_MODE: "network" })).toBe(false);
    expect(hasEnvConfig({ ALLOWED_IPS: " , " })).toBe(false);
    expect(hasEnvConfig({ ALLOWED_IPS: HOME_IPV4 })).toBe(true);
    expect(hasEnvConfig({ ACCESS_MODE: "public" })).toBe(true);
    expect(hasEnvConfig({ CAREGIVER_PIN: "1234" })).toBe(true);
  });

  test("are read until the first save, then imported once: networks canonical, PIN hashed", async () => {
    const db = await freshDb();
    const env = { DB: db, ACCESS_MODE: "invite", ALLOWED_IPS: "203.0.113.10, 2001:DB8:0:0::/64", CAREGIVER_PIN: "4321" };
    const before = await loadSettings(env);
    expect(before).toMatchObject({ source: "environment", setupComplete: true, accessMode: "invite" });

    const imported = await importEnvSettings(env);
    expect(imported).toBe(true);
    const again = await importEnvSettings(env);
    expect(again).toBe(false);

    const after = await loadSettings(env, { fresh: true });
    expect(after).toMatchObject({ source: "database", setupComplete: true, accessMode: "invite", caregiver: { enabled: true } });
    expect(after.networks.map((network) => network.entry).toSorted()).toEqual(["2001:db8::/64", "203.0.113.10"]);
    expect(after.caregiver.pin?.kind).toBe("pbkdf2-sha256");
    const stored = await database(db).select().from(settingsTable).get();
    expect(JSON.stringify(stored)).not.toContain("4321");
  });

  test("a database that can't be read fails loudly (the guard turns that into 503)", async () => {
    const throwing = { prepare: () => { throw new Error("down"); }, batch: () => { throw new Error("down"); } } as unknown as D1Database;
    const loading = loadSettings({ DB: throwing });
    await expect(loading).rejects.toThrow();
  });
});

describe("caregiver PIN", () => {
  test("hashes are salted, verify in constant time, and their fingerprint changes with the PIN", async () => {
    const first = await hashPin("2468");
    const second = await hashPin("2468");
    expect(first.hash).not.toBe(second.hash);
    const right = await verifyPin(" 2468 ", first);
    const wrong = await verifyPin("2469", first);
    expect([right, wrong]).toEqual([true, false]);
    expect(pinFingerprint(first)).not.toBe(pinFingerprint(second));
  });
});

describe("home networks", () => {
  test("one entry per network, whatever the spelling, up to the limit", async () => {
    const db = await freshDb();
    const added = await addNetwork(db, "Home", "2001:DB8::1:0/64");
    expect(added).toMatchObject({ ok: true, network: { entry: "2001:db8::/64" } });
    const respelled = await addNetwork(db, "Again", "2001:0db8:0:0::/64");
    expect(respelled).toEqual({ ok: false, reason: "duplicate" });
    const junk = await addNetwork(db, "Junk", "not an address");
    expect(junk).toEqual({ ok: false, reason: "invalid" });
    const entries = Array.from({ length: 19 }, (_, i) => `203.0.113.${i + 1}`);
    await Promise.all(entries.map((entry) => addNetwork(db, "x", entry)));
    const overLimit = await addNetwork(db, "One too many", "198.51.100.1");
    expect(overLimit).toEqual({ ok: false, reason: "full" });
  });
});

describe("setup", () => {
  test("a fresh deploy is closed with a setup page, even at home, until setup is finished", async () => {
    const site = await freshSite();
    const atHome = await site.visit(HOME_IPV4);
    expect(atHome.status).toBe(403);
    const page = await atHome.text();
    expect(page).toContain(SETUP_TITLE);
    const admin = await site.visit(STRANGER, "/admin");
    expect(admin.status).toBe(200);
  });

  test("the wizard: house, this network, caregiver, sample content, finish -> the guide opens at home only", async () => {
    const site = await freshSite();
    const loaded = await site.load();
    expect(loaded.settings).toMatchObject({ setupComplete: false, databaseReady: true, here: { entry: HOME_IPV4, saved: false } });

    const house = await site.post({ intent: "setup-house", next: "setup", title: "The Lake House", "wifi.network": "Lakeside", "wifi.password": "pike-2026" });
    expect(locationOf(house)).toBe("/admin?view=setup&step=access");
    const guest = await readGuide(site.env.CONTENT_BUCKET, "guest");
    expect(guest).toMatchObject({ title: "The Lake House", wifi: { network: "Lakeside", password: "pike-2026" } });

    await site.post({ intent: "set-access", next: "setup", step: "access", mode: "network" });
    await site.post({ intent: "add-network", next: "setup", step: "access", label: "Home", entry: HOME_IPV4 });
    const withNetwork = await site.load();
    expect(withNetwork.settings.here.saved).toBe(true);

    const caregiver = await site.post({ intent: "set-caregiver", next: "setup", step: "caregiver", enabled: "true", pin: "2468", confirm: "2468" });
    expect(statusOf(caregiver)).toBe(303);
    const content = await site.post({ intent: "setup-content", next: "setup", choice: "sample" });
    expect(locationOf(content)).toBe("/admin?view=setup&step=done");
    const finished = await site.post({ intent: "finish-setup" });
    expect(locationOf(finished)).toBe("/admin?view=sign&welcome=1");

    const atHome = await site.visit(HOME_IPV4);
    const stranger = await site.visit(STRANGER);
    expect([atHome.status, stranger.status]).toEqual([200, 403]);
  });

  test("“This is my home network” before any other setting is saved still sticks", async () => {
    const site = await freshSite();
    await site.post({ intent: "add-network", next: "setup", step: "access", label: "Home", entry: HOME_IPV4 });
    const loaded = await site.load();
    expect(loaded.settings.networks.map((network) => network.entry)).toEqual([HOME_IPV4]);
    expect(loaded.settings).toMatchObject({ setupComplete: false, here: { saved: true } });
  });

  test("a blank start empties both guides but keeps the house's name and Wi-Fi", async () => {
    const site = await freshSite();
    await site.post({ intent: "setup-house", next: "setup", title: "Flat 4", "wifi.network": "Flat4", "wifi.password": "" });
    const res = await site.post({ intent: "setup-content", next: "setup", choice: "blank" });
    expect(statusOf(res)).toBe(303);
    const [guest, caregiver] = await Promise.all([readGuide(site.env.CONTENT_BUCKET, "guest"), readGuide(site.env.CONTENT_BUCKET, "caregiver")]);
    expect(guest).toMatchObject({ title: "Flat 4", wifi: { network: "Flat4" }, sections: [] });
    expect(caregiver.sections).toEqual([]);
  });

  test("the interview choice goes to the interview", async () => {
    const site = await freshSite();
    const res = await site.post({ intent: "setup-content", next: "setup", choice: "interview" });
    expect(locationOf(res)).toBe("/admin?view=interview");
  });
});

describe("/admin settings posts", () => {
  test("need an admin session", async () => {
    const site = await freshSite();
    const anonymous = postAdmin({ intent: "set-access", mode: "public" }, { origin: ORIGIN });
    const res = await settle(() => adminAction(anonymous, site.env));
    expect(statusOf(res)).toBe(401);
    const current = await loadSettings(site.env, { fresh: true });
    expect(current.source).toBe("environment");
  });

  test("reject bad input with field messages, and never echo a PIN", async () => {
    const site = await freshSite();
    const badMode = await site.post({ intent: "set-access", mode: "everyone" });
    expect(statusOf(badMode)).toBe(400);
    const badNetwork = await site.post({ intent: "add-network", label: "", entry: "300.1.1.1" });
    expect(badNetwork).toMatchObject({ data: { settingsForm: "add-network", fieldErrors: { label: expect.any(String), entry: expect.any(String) } } });
    const mismatch = await site.post({ intent: "set-caregiver", enabled: "true", pin: "2468", confirm: "2469" });
    expect(mismatch).toMatchObject({ data: { fieldErrors: { confirm: "The two codes don't match" } } });
    expect(JSON.stringify(mismatch)).not.toContain("2468");
    const noPin = await site.post({ intent: "set-caregiver", enabled: "true" });
    expect(statusOf(noPin)).toBe(400);
  });

  test("changing the caregiver PIN signs caregivers out; turning the guide off hides it", async () => {
    const site = await freshSite();
    await saveSettings({ ...site.env, DB: site.db }, { setupComplete: true, accessMode: "public" });
    await site.post({ intent: "set-caregiver", enabled: "true", pin: "2468", confirm: "2468" });

    const unlock = await settle(() => caregiverAction(postCaregiver({ intent: "unlock", pin: "2468" }), site.env));
    const caregiverCookie = cookiePair(unlock instanceof Response ? unlock.headers.get("Set-Cookie") : null, "cg_session");
    const signedIn = await isCaregiverUnlocked(get("/caregiver", caregiverCookie), site.env);
    expect(signedIn).toBe(true);

    await site.post({ intent: "set-caregiver", enabled: "true", pin: "1357", confirm: "1357" });
    const afterChange = await isCaregiverUnlocked(get("/caregiver", caregiverCookie), site.env);
    expect(afterChange).toBe(false);

    await site.post({ intent: "set-caregiver", enabled: "false" });
    const off = await settle(() => caregiverAction(postCaregiver({ intent: "unlock", pin: "1357" }), site.env));
    expect(statusOf(off)).toBe(404);
  });

  test("the assistant switch is stored", async () => {
    const site = await freshSite();
    await site.post({ intent: "set-assistant", enabled: "false" });
    const loaded = await site.load();
    expect(loaded.settings.assistant.enabled).toBe(false);
  });

  test("the assistant's model is stored, and every assistant uses it", async () => {
    const site = await freshSite();
    const before = await site.load();
    expect(before.settings.assistant.model).toBe("@cf/zai-org/glm-5.3");

    await site.post({ intent: "set-assistant", enabled: "true", model: "openai/gpt-6-luna" });
    const loaded = await site.load();
    expect(loaded.settings.assistant).toMatchObject({ enabled: true, model: "openai/gpt-6-luna", pinnedModel: null });
    const model = (await assistantModel({} as Ai, site.env)) as unknown as { modelId: string };
    expect(model.modelId).toBe("gpt-6-luna");

    // Switching the assistant off from a form without the model keeps it.
    await site.post({ intent: "set-assistant", enabled: "false" });
    const off = await site.load();
    expect(off.settings.assistant).toMatchObject({ enabled: false, model: "openai/gpt-6-luna" });
  });

  test("only listed models can be picked", async () => {
    const site = await freshSite();
    const rejected = await site.post({ intent: "set-assistant", enabled: "true", model: "anthropic/claude-opus-5.6" });
    expect(statusOf(rejected)).toBe(400);
    const loaded = await site.load();
    expect(loaded.settings.assistant.model).toBe("@cf/zai-org/glm-5.3");
  });

  test("AI_MODEL wins over the setting", async () => {
    const site = await freshSite({ AI_MODEL: "anthropic/claude-haiku-5.5" });
    await site.post({ intent: "set-assistant", enabled: "true", model: "openai/gpt-6-luna" });
    const loaded = await site.load();
    expect(loaded.settings.assistant.pinnedModel).toBe("anthropic/claude-haiku-5.5");
    const model = (await assistantModel({} as Ai, site.env)) as unknown as { modelId: string };
    expect(model.modelId).toBe("claude-haiku-5.5");
  });
});
