/**
 * The editor's assistant: applying the model's structured edits to a draft
 * (pure), and the guards in front of the model. No model runs here.
 */
import { describe, expect, test } from "bun:test";
import { RouterContextProvider } from "react-router";
import { defaultCaregiverGuide } from "../app/content/caregiver.server";
import { defaultGuestGuide } from "../app/content/guest.server";
import { ASSIST_LIMITS } from "../app/content/schema";
import { applyEdits, handleAssist, ProposalSchema, type Guides } from "../app/lib/assist/assist.server";
import { cloudflareContext } from "../app/lib/cloudflare.server";
import { createSessionToken } from "../app/lib/session.server";
import { action as assistAction } from "../app/routes/admin-assist";
import { ORIGIN, adminKeys, baseEnv, req } from "./helpers";

const guides: Guides = { guest: defaultGuestGuide, caregiver: defaultCaregiverGuide };
const first = defaultGuestGuide.sections[0]!;

describe("applyEdits", () => {
  test("never mutates the draft it was given", () => {
    const before = JSON.stringify(guides);
    applyEdits(guides, [{ op: "updateSection", guide: "guest", id: first.id, body: "New body" }]);
    expect(JSON.stringify(guides)).toBe(before);
  });

  test("updates only what changed and reports it", () => {
    const { guides: next, changes } = applyEdits(guides, [
      { op: "updateSection", guide: "guest", id: first.id, title: first.title, body: "New body" },
    ]);
    expect(next.guest.sections[0]!.body).toBe("New body");
    expect(next.guest.sections[0]!.images).toEqual(first.images);
    expect(changes).toEqual([`Guest › ${first.title}: updated body`]);
  });

  test("adds after a section, removes, and replaces quick facts", () => {
    const { guides: next, changes, problems } = applyEdits(guides, [
      { op: "addSection", guide: "guest", id: "laundry", title: "Laundry", body: "Pods are on the shelf.", after: first.id },
      { op: "removeSection", guide: "caregiver", id: defaultCaregiverGuide.sections[0]!.id },
      { op: "setQuickFacts", guide: "guest", id: first.id, facts: [{ label: "Door", value: "Blue" }] },
    ]);
    expect(next.guest.sections[1]!.id).toBe("laundry");
    expect(next.caregiver.sections).toHaveLength(defaultCaregiverGuide.sections.length - 1);
    expect(next.guest.sections[0]!.quickFacts).toEqual([{ label: "Door", value: "Blue" }]);
    expect(changes).toHaveLength(3);
    expect(problems).toEqual([]);
  });

  test("settings go to the right guide; unknown sections are reported, not invented", () => {
    const { guides: next, changes, problems } = applyEdits(guides, [
      { op: "updateSettings", guide: "guest", wifiPassword: "new-password" },
      { op: "updateSettings", guide: "caregiver", emergencyNote: "Gate is on the left." },
      { op: "updateSection", guide: "guest", id: "nope", body: "x" },
    ]);
    expect(next.guest.wifi.password).toBe("new-password");
    expect(next.guest.wifi.network).toBe(defaultGuestGuide.wifi.network);
    expect(next.caregiver.emergencyNote).toBe("Gate is on the left.");
    expect(changes).toEqual(["Guest settings: updated Wi-Fi password", "Caregiver settings: updated emergencyNote"]);
    expect(problems).toEqual(['No guest section "nope"']);
  });

  test("the proposal schema needs at least one edit and caps them", () => {
    expect(ProposalSchema.safeParse({ summary: "x", edits: [] }).success).toBe(false);
    const edit = { op: "removeSection", guide: "guest", id: "a" };
    expect(ProposalSchema.safeParse({ summary: "x", edits: Array.from({ length: 13 }, () => edit) }).success).toBe(false);
  });
});

const fakeAi = {} as Ai;
const assist = (body: unknown, headers: Record<string, string> = {}) =>
  req("/admin/assist", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("handleAssist guards (before any model call)", () => {
  const ok = { request: "Add a laundry section", draft: guides };

  test("off without an AI binding or with ASK_ASSISTANT=off", async () => {
    expect((await handleAssist(assist(ok), {})).status).toBe(404);
    expect((await handleAssist(assist(ok), { AI: fakeAi, ASK_ASSISTANT: "off" })).status).toBe(404);
  });

  test("rejects cross-site, non-JSON, malformed, empty, overlong and oversized requests", async () => {
    const env = { AI: fakeAi };
    expect((await handleAssist(assist(ok, { Origin: "https://evil.example" }), env)).status).toBe(403);
    expect((await handleAssist(assist(ok, { "Content-Type": "text/plain" }), env)).status).toBe(400);
    expect((await handleAssist(assist("{nope"), env)).status).toBe(400);
    expect((await handleAssist(assist({ ...ok, request: "  " }), env)).status).toBe(400);
    expect((await handleAssist(assist({ ...ok, request: "x".repeat(ASSIST_LIMITS.request + 1) }), env)).status).toBe(400);
    expect((await handleAssist(assist("x".repeat(ASSIST_LIMITS.body + 1)), env)).status).toBe(413);
  });

  test("an invalid draft is refused (422)", async () => {
    const res = await handleAssist(assist({ ...ok, draft: { guest: { title: "" }, caregiver: guides.caregiver } }), { AI: fakeAi });
    expect(res.status).toBe(422);
  });

  test("rate limited per IP", async () => {
    const limiter = { limit: async () => ({ success: false }) };
    expect((await handleAssist(assist(ok), { AI: fakeAi, ASK_LIMITER: limiter })).status).toBe(429);
  });
});

describe("handleAssist when the model misbehaves", () => {
  const ok = { request: "Add a laundry section", draft: guides };

  test("an answer without a proposeChanges call is retried once, then refused (422)", async () => {
    let calls = 0;
    // A Workers AI binding that only ever answers in prose.
    const chatty = { run: async () => ((calls += 1), { response: "Sure, I can help with that!" }) } as unknown as Ai;
    const res = await handleAssist(assist(ok), { AI: chatty });
    expect(res.status).toBe(422);
    expect(calls).toBe(2);
  });

  test("a model that can't be reached is a 502 with a plain message, not a crash", async () => {
    const broken = {
      run: async () => {
        throw new Error("Insufficient unified billing credits");
      },
    } as unknown as Ai;
    const originalError = console.error;
    console.error = () => {};
    const res = await handleAssist(assist(ok), { AI: broken });
    console.error = originalError;
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toBe("The assistant isn't available right now. Try again in a minute.");
  });
});

describe("POST /admin/assist route", () => {
  const env = { ...baseEnv, AI: fakeAi, ASK_ASSISTANT: "off" };
  const context = new RouterContextProvider(new Map([[cloudflareContext, { env: env as unknown as Env, ctx: {} as ExecutionContext }]]));
  type Action = (args: { request: Request; params: object; context: RouterContextProvider }) => Promise<Response>;
  const call = (request: Request) => (assistAction as unknown as Action)({ request, params: {}, context });

  test("needs an admin session; a caregiver session doesn't count", async () => {
    expect((await call(assist({}))).status).toBe(401);
    const caregiver = `admin_session=${await createSessionToken("caregiver", { pin: baseEnv.CAREGIVER_PIN, secret: baseEnv.SESSION_SECRET })}`;
    expect((await call(assist({}, { Cookie: caregiver }))).status).toBe(401);
    const admin = `admin_session=${await createSessionToken("admin", adminKeys)}`;
    // Unlocked: it reaches the handler (here switched off, so 404 rather than a model call).
    expect((await call(assist({}, { Cookie: admin }))).status).toBe(404);
  });
});
