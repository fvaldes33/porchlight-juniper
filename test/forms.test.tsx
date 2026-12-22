/**
 * react-hook-form + zod forms: progressive enhancement (real HTML posts that
 * work before hydration), server errors rendered through FormMessage during
 * SSR, and one set of zod schemas shared by the browser resolver and the
 * authoritative server actions.
 */
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { zodResolver } from "@hookform/resolvers/zod";
import { get, type FieldErrors, type ResolverOptions } from "react-hook-form";

import { AdminEditor } from "../app/components/admin/admin-editor";
import { toFieldErrors, toFormValues, toPayload, type AdminFormValues } from "../app/components/admin/draft";
import { LockScreen } from "../app/components/lock-screen";
import { defaultCaregiverGuide } from "../app/content/caregiver.server";
import { defaultGuestGuide } from "../app/content/guest.server";
import { AdminContentSchema } from "../app/content/schema";
import { adminAction, type AdminActionData } from "../app/lib/admin.server";
import { MAX_PIN_LENGTH, PinFormSchema } from "../app/lib/pin-form";
import { ADMIN_SESSION, createSessionToken } from "../app/lib/session.server";
import { adminKeys, baseEnv, DISTINCTIVE_CAREGIVER_STRINGS, fakeBucket, isData, postAdmin, statusOf } from "./helpers";

const saved = { guest: defaultGuestGuide, caregiver: defaultCaregiverGuide };
const tags = (html: string, tag: string) => [...html.matchAll(new RegExp(`<${tag}\\b[^>]*>`, "g"))].map((m) => m[0]);
const attr = (tagHtml: string, name: string) => tagHtml.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];

describe("PIN form schema (shared by browser and server)", () => {
  test("trims, requires a value, caps the length", () => {
    expect(PinFormSchema.safeParse({ pin: "  1234 " })).toEqual({ success: true, data: { pin: "1234" } });
    expect(PinFormSchema.safeParse({ pin: "   " }).success).toBe(false);
    expect(PinFormSchema.safeParse({ pin: "1".repeat(MAX_PIN_LENGTH) }).success).toBe(true);
    expect(PinFormSchema.safeParse({ pin: "1".repeat(MAX_PIN_LENGTH + 1) }).success).toBe(false);
  });

  test("zodResolver reports the same message the screen shows", async () => {
    const result = await zodResolver(PinFormSchema)({ pin: "" }, undefined, resolverOptions());
    expect((result.errors as FieldErrors<{ pin: string }>).pin?.message).toBe("Enter the code");
  });
});

describe("LockScreen: a real HTML form before hydration", () => {
  test("method=post, action, named fields, native `required`, no novalidate in SSR", () => {
    const html = renderToStaticMarkup(
      <LockScreen title="Edit the guide" description="Enter the admin PIN." action="/admin" inputLabel="Admin PIN" inputMode="text" />,
    );
    const [form] = tags(html, "form");
    expect(attr(form!, "method")).toBe("post");
    expect(attr(form!, "action")).toBe("/admin");
    expect(form).not.toContain("novalidate");
    const inputs = tags(html, "input");
    expect(inputs.some((i) => attr(i, "name") === "intent" && attr(i, "value") === "unlock" && attr(i, "type") === "hidden")).toBe(true);
    const pin = inputs.find((i) => attr(i, "name") === "pin")!;
    expect(attr(pin, "type")).toBe("password");
    expect(pin).toContain('required=""');
    expect(attr(pin, "aria-invalid")).toBe("false");
    // The label is wired to the input by FormLabel/FormControl.
    expect(html).toContain(`for="${attr(pin, "id")}"`);
    expect(html).not.toContain('data-slot="form-message"');
  });

  test("server error renders through FormMessage during SSR (works without JS)", () => {
    const html = renderToStaticMarkup(
      <LockScreen title="Caregiver guide" description="Enter the code." action="/caregiver/section/kids" next="/caregiver/section/kids" error="Incorrect code" />,
    );
    const pin = tags(html, "input").find((i) => attr(i, "name") === "pin")!;
    expect(attr(pin, "aria-invalid")).toBe("true");
    const messageId = html.match(/data-slot="form-message" id="([^"]+)"[^>]*>Incorrect code</)?.[1];
    expect(messageId).toBeDefined();
    expect(attr(pin, "aria-describedby")).toContain(messageId!);
    expect(tags(html, "input").some((i) => attr(i, "name") === "next" && attr(i, "value") === "/caregiver/section/kids")).toBe(true);
    for (const s of DISTINCTIVE_CAREGIVER_STRINGS) expect(html).not.toContain(s);
  });
});

describe("AdminEditor: SSR markup", () => {
  test("save form posts multipart to /admin with only intent/tab/payload/photos named; Save waits for hydration; lock form is native", () => {
    const html = renderToStaticMarkup(<AdminEditor {...saved} saved={false} initialTab="guest" />);
    const forms = [...html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/g)];
    const lock = forms.find((f) => f[2]!.includes('value="lock"'))!;
    expect(lock[1]).toContain('method="post"');
    expect(lock[1]).toContain('action="/admin"');
    const save = forms.find((f) => f[2]!.includes('value="save"'))!;
    expect(save[1]).toContain('method="post"');
    expect(save[1]).toContain('action="/admin"');
    expect(save[1]!.toLowerCase()).toContain('enctype="multipart/form-data"');
    const named = tags(save[2]!, "input").map((i) => attr(i, "name")).filter(Boolean);
    expect(named.toSorted()).toEqual(["intent", "payload", "photos", "tab"]);
    expect(save[2]).toMatch(/<button[^>]*type="submit"[^>]*disabled=""/);
    expect(html).toContain(`value="${defaultGuestGuide.title}"`);
  });

  test("server zod issues land in FormMessage slots (and their sections open) during SSR", () => {
    const issues = [
      { guide: "guest" as const, path: ["title"], message: "Title is required" },
      { guide: "guest" as const, path: ["sections", 1, "id"], message: "ID must be a URL slug: lowercase letters, numbers and single dashes" },
    ];
    const guest = structuredClone(defaultGuestGuide);
    guest.title = "";
    guest.sections[1]!.id = "Bad Id";
    const draft = { guest, caregiver: defaultCaregiverGuide };
    const html = renderToStaticMarkup(
      <AdminEditor {...saved} draft={draft} issues={issues} error="Nothing was saved." saved={false} initialTab="guest" />,
    );
    const messages = [...html.matchAll(/data-slot="form-message"[^>]*>([^<]+)</g)].map((m) => m[1]);
    expect(messages).toContain("Title is required");
    expect(messages).toContain("ID must be a URL slug: lowercase letters, numbers and single dashes");
    expect(html).toContain('value="Bad Id"');
    expect(html).toContain("Needs attention");
  });
});

describe("one schema, both sides", () => {
  test("the browser resolver and the /admin action reject the same draft with the same messages", async () => {
    const values = toFormValues(saved);
    values.guest.title = "   ";
    values.guest.sections[1]!.id = "Bad Id";
    values.caregiver.sections[0]!.quickFacts![0]!.label = "";

    const client = await zodResolver(AdminContentSchema)(values, undefined, resolverOptions<AdminFormValues>());
    const errors = client.errors as FieldErrors<AdminFormValues>;
    const clientMessages = [
      errors.guest?.title?.message,
      errors.guest?.sections?.[1]?.id?.message,
      errors.caregiver?.sections?.[0]?.quickFacts?.[0]?.label?.message,
    ];

    const token = await createSessionToken(ADMIN_SESSION.scope, adminKeys);
    const { bucket, puts } = fakeBucket();
    const res = await adminAction(
      postAdmin({ intent: "save", tab: "guest", payload: JSON.stringify(values) }, { cookie: `admin_session=${token}` }),
      { ...baseEnv, CONTENT_BUCKET: bucket },
    );
    expect(statusOf(res)).toBe(400);
    expect(puts).toEqual([]);
    if (!isData(res)) throw new Error("expected data()");
    const server = res.data as Extract<AdminActionData, { issues: unknown }>;
    const at = (guide: string, path: string) => server.issues.find((i) => i.guide === guide && i.path.join(".") === path)?.message;
    expect([at("guest", "title"), at("guest", "sections.1.id"), at("caregiver", "sections.0.quickFacts.0.label")]).toEqual(clientMessages);
    expect(clientMessages.every(Boolean)).toBe(true);
  });

  test("valid editor values resolve, and the cleaned payload saves", async () => {
    const values = toFormValues(saved);
    const client = await zodResolver(AdminContentSchema)(values, undefined, resolverOptions<AdminFormValues>());
    expect(client.errors).toEqual({});
    const payload = toPayload(client.values as never);
    expect(AdminContentSchema.safeParse(payload).success).toBe(true);
  });
});

describe("form model helpers", () => {
  test("toFormValues: optional strings become '', lists always exist; a rejected draft wins over saved content", () => {
    const v = toFormValues(saved, { guest: { title: "Draft", sections: [{ id: "x", title: "X" }] }, caregiver: null });
    expect(v.guest.title).toBe("Draft");
    expect(v.guest.wifi).toEqual({ network: "", password: "", note: "" });
    expect(v.guest.sections).toEqual([{ id: "x", title: "X", icon: undefined, summary: "", body: "", quickFacts: [], images: [] }]);
    expect(v.caregiver.title).toBe(defaultCaregiverGuide.title);
  });

  test("toPayload drops empty optionals and false flags", () => {
    const values = toFormValues(saved);
    values.guest.wifi.note = "";
    values.guest.sections[0]!.summary = "";
    values.guest.sections[0]!.quickFacts = [{ label: "A", value: "1", tel: false, copyable: true }];
    const parsed = AdminContentSchema.parse(values);
    const payload = toPayload(parsed);
    expect(payload.guest.wifi.note).toBeUndefined();
    expect(payload.guest.sections[0]!.summary).toBeUndefined();
    expect(payload.guest.sections[0]!.quickFacts).toEqual([{ label: "A", value: "1", copyable: true }]);
  });

  test("toFieldErrors nests server issues by path; list-level issues go to `.root`; first message per field wins", () => {
    const errors = toFieldErrors([
      { guide: "guest", path: ["sections"], message: "At most 40 sections" },
      { guide: "guest", path: ["sections", 2, "title"], message: "Title is required" },
      { guide: "guest", path: ["sections", 2, "title"], message: "ignored duplicate" },
      { guide: "caregiver", path: ["sections", 0, "quickFacts", 1, "value"], message: "Value is required" },
    ]);
    expect(get(errors, "guest.sections.root.message")).toBe("At most 40 sections");
    expect(get(errors, "guest.sections.2.title")).toEqual({ type: "server", message: "Title is required" });
    expect(get(errors, "caregiver.sections.0.quickFacts.1.value.message")).toBe("Value is required");
    expect(toFieldErrors([])).toBeUndefined();
  });
});

function resolverOptions<T extends Record<string, unknown> = { pin: string }>(): ResolverOptions<T> {
  return { fields: {}, shouldUseNativeValidation: false } as ResolverOptions<T>;
}
