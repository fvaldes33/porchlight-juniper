/**
 * The setup interview: its record tool (applied to the turn's draft, never
 * saved) and the guards in front of the model. No model runs here.
 */
import { describe, expect, test } from "bun:test";
import { RouterContextProvider } from "react-router";
import { defaultCaregiverGuide } from "../app/content/caregiver.server";
import { defaultGuestGuide } from "../app/content/guest.server";
import { INTERVIEW_LIMITS } from "../app/content/schema";
import type { Guides } from "../app/lib/assist/assist.server";
import { handleInterview, interviewTools, type InterviewSinks, type InterviewTurn } from "../app/lib/assist/interview.server";
import { cloudflareContext } from "../app/lib/cloudflare.server";
import { createSessionToken } from "../app/lib/session.server";
import { action as interviewAction } from "../app/routes/admin-interview";
import { ORIGIN, adminKeys, baseEnv, req } from "./helpers";

const guides: Guides = { guest: defaultGuestGuide, caregiver: defaultCaregiverGuide };
const first = defaultGuestGuide.sections[0]!;

function recorder() {
  const drafts: { guides: Guides; changes: string[] }[] = [];
  const done: { summary: string }[] = [];
  const sinks: InterviewSinks = { writeDraft: (draft) => drafts.push(draft), writeDone: (finished) => done.push(finished) };
  const turn: InterviewTurn = { guides, recorded: false, attempts: 0 };
  const { recordAnswer } = interviewTools(turn, sinks);
  const record = (input: Parameters<NonNullable<typeof recordAnswer.execute>>[0]) =>
    recordAnswer.execute!(input, { toolCallId: "t", messages: [], context: undefined as never });
  return { turn, drafts, done, record };
}

describe("recordAnswer", () => {
  test("applies the edits to the turn's draft and streams it, without touching the original", async () => {
    const { turn, drafts, record } = recorder();
    const result = await record({ edits: [{ op: "updateSection", guide: "guest", id: first.id, body: "Park on the left." }], done: false });
    expect(result).toMatchObject({ ok: true });
    expect(turn.recorded).toBe(true);
    expect(turn.guides.guest.sections[0]!.body).toBe("Park on the left.");
    expect(guides.guest.sections[0]!.body).toBe(first.body);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]!.changes).toEqual([`Guest › ${first.title}: updated body`]);
  });

  test("an answer with nothing to record still counts as recorded", async () => {
    const { turn, drafts, record } = recorder();
    const result = await record({ edits: [], done: false });
    expect(result).toEqual({ ok: true, changes: [] });
    expect(turn.recorded).toBe(true);
    expect(drafts).toHaveLength(0);
  });

  test("edits a save would reject are refused with the reason, so the model can retry", async () => {
    const { turn, drafts, record } = recorder();
    const result = await record({ edits: [{ op: "updateSection", guide: "guest", id: first.id, title: "" }], done: false });
    expect(result).toMatchObject({ ok: false });
    expect(turn.recorded).toBe(false);
    expect(turn.attempts).toBe(1);
    expect(turn.guides).toBe(guides);
    expect(drafts).toHaveLength(0);
  });

  test("done closes the interview with a summary", async () => {
    const { done, record } = recorder();
    await record({ edits: [], done: true, summary: "All set." });
    expect(done).toEqual([{ summary: "All set." }]);
  });
});

const fakeAi = {} as Ai;
const userMessage = (text: string) => ({ id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text }] });
const interview = (body: unknown, headers: Record<string, string> = {}) =>
  req("/admin/interview", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const on = { caregiverOn: true };

describe("handleInterview guards (before any model call)", () => {
  const ok = { messages: [userMessage("We park on the left.")], draft: guides };

  test("off without an AI binding or with ASK_ASSISTANT=off", async () => {
    const noAi = await handleInterview(interview(ok), {}, on);
    expect(noAi.status).toBe(404);
    const off = await handleInterview(interview(ok), { AI: fakeAi, ASK_ASSISTANT: "off" }, on);
    expect(off.status).toBe(404);
  });

  test("rejects cross-site, malformed, empty and oversized requests", async () => {
    const env = { AI: fakeAi };
    expect((await handleInterview(interview(ok, { Origin: "https://evil.example" }), env, on)).status).toBe(403);
    expect((await handleInterview(interview("{nope"), env, on)).status).toBe(400);
    expect((await handleInterview(interview({ ...ok, messages: [] }), env, on)).status).toBe(400);
    const tooMany = Array.from({ length: INTERVIEW_LIMITS.messages + 1 }, () => userMessage("hi"));
    expect((await handleInterview(interview({ ...ok, messages: tooMany }), env, on)).status).toBe(400);
    const huge = interview(ok, { "Content-Length": String(10_000_000) });
    expect((await handleInterview(huge, env, on)).status).toBe(413);
  });

  test("the last message has to be the owner's, and answers have a length cap", async () => {
    const env = { AI: fakeAi };
    const assistantLast = { ...ok, messages: [...ok.messages, { id: "a", role: "assistant", parts: [{ type: "text", text: "Thanks" }] }] };
    expect((await handleInterview(interview(assistantLast), env, on)).status).toBe(400);
    const essay = { ...ok, messages: [userMessage("x".repeat(INTERVIEW_LIMITS.answer + 1))] };
    expect((await handleInterview(interview(essay), env, on)).status).toBe(413);
  });

  test("an invalid draft is refused (422)", async () => {
    const res = await handleInterview(interview({ ...ok, draft: { guest: { title: "" }, caregiver: guides.caregiver } }), { AI: fakeAi }, on);
    expect(res.status).toBe(422);
  });

  test("rate limited per IP", async () => {
    const limiter = { limit: async () => ({ success: false }) };
    expect((await handleInterview(interview(ok), { AI: fakeAi, ASK_LIMITER: limiter }, on)).status).toBe(429);
  });
});

describe("POST /admin/interview route", () => {
  const env = { ...baseEnv, AI: fakeAi, ASK_ASSISTANT: "off" };
  const context = new RouterContextProvider(new Map([[cloudflareContext, { env: env as unknown as Env, ctx: {} as ExecutionContext }]]));
  type Action = (args: { request: Request; params: object; context: RouterContextProvider }) => Promise<Response>;
  const call = (request: Request) => (interviewAction as unknown as Action)({ request, params: {}, context });

  test("needs an admin session; a caregiver session doesn't count", async () => {
    expect((await call(interview({}))).status).toBe(401);
    const caregiver = `admin_session=${await createSessionToken("caregiver", { pin: baseEnv.CAREGIVER_PIN, secret: baseEnv.SESSION_SECRET })}`;
    expect((await call(interview({}, { Cookie: caregiver }))).status).toBe(401);
    const admin = `admin_session=${await createSessionToken("admin", adminKeys)}`;
    // Unlocked: it reaches the handler (here switched off, so 404 rather than a model call).
    expect((await call(interview({}, { Cookie: admin }))).status).toBe(404);
  });
});
