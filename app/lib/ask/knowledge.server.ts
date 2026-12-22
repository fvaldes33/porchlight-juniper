/**
 * What the house assistant may know, per area, and how it is written into the
 * system prompt. The guest assistant only ever gets the guest guide; the
 * caregiver assistant (after the caregiver PIN) gets both guides.
 */
import type { CaregiverGuide, GuestGuide, Section } from "~/content/schema";
import type { GuideArea } from "~/content/canvas";

export interface HouseKnowledge {
  area: GuideArea;
  guest: GuestGuide;
  /** Only present for the caregiver area. */
  caregiver?: CaregiverGuide;
}

/** One section, with the links and photo routes of the guide it belongs to. */
export interface KnownSection {
  section: Section;
  href: string;
  mediaBase: string;
  /** Caregiver pages need full document loads (Path=/caregiver cookie). */
  reloadDocument: boolean;
}

/** Sections the asker may see; the area's own guide wins on an id clash. */
export function knownSections(k: HouseKnowledge): Map<string, KnownSection> {
  const map = new Map<string, KnownSection>();
  for (const section of k.caregiver?.sections ?? []) {
    map.set(section.id, { section, href: `/caregiver/section/${section.id}`, mediaBase: "/caregiver/media", reloadDocument: true });
  }
  for (const section of k.guest.sections) {
    if (!map.has(section.id)) map.set(section.id, { section, href: `/section/${section.id}`, mediaBase: "/media", reloadDocument: false });
  }
  return map;
}

function sectionText(s: Section): string {
  const lines = [`## Section \`${s.id}\`: ${s.title}`];
  if (s.summary) lines.push(`Summary: ${s.summary}`);
  if (s.quickFacts?.length) {
    lines.push("Quick facts (label: value):");
    for (const f of s.quickFacts) lines.push(`- ${f.label}: ${f.value}${f.tel ? " (phone)" : ""}`);
  }
  if (s.images?.length) {
    lines.push("Photos (id: what it shows):");
    for (const img of s.images) lines.push(`- \`${img.id}\`: ${img.alt}${img.caption ? ` (${img.caption})` : ""}`);
  }
  if (s.body.trim()) lines.push("", s.body.trim());
  return lines.join("\n");
}

export function guideText(k: HouseKnowledge): string {
  const parts = [
    `# Guest guide: ${k.guest.title}`,
    k.guest.subtitle,
    `Guest Wi-Fi network: ${k.guest.wifi.network}. (Show the password with the wifi block; never type it.)`,
    ...k.guest.sections.map(sectionText),
  ];
  if (k.caregiver) {
    parts.push(
      `# Caregiver guide: ${k.caregiver.title}`,
      k.caregiver.subtitle,
      k.caregiver.emergencyAddress ? `Emergency address (for 911): ${k.caregiver.emergencyAddress}` : "",
      k.caregiver.emergencyNote ? `Emergency note: ${k.caregiver.emergencyNote}` : "",
      ...k.caregiver.sections.map(sectionText),
    );
  }
  return parts.filter(Boolean).join("\n\n");
}

export function systemPrompt(k: HouseKnowledge, now = new Date()): string {
  const who =
    k.area === "caregiver"
      ? "a trusted caregiver (babysitter, grandparent or house-sitter) who unlocked the caregiver guide"
      : "a guest staying at the house";
  return `You are the house assistant for "${k.guest.title}". You are talking with ${who}, usually on a phone, often mid-task (standing at the espresso machine, putting a kid to bed).

# How to answer
- Use ONLY the guide below. If it doesn't cover something, say so plainly and point to who to ask (the hosts' contact facts). Never guess codes, numbers, times or locations.
- Every answer is a sign on the canvas: call \`showOnCanvas\` once per answer with a few blocks, then write 1-3 short sentences in chat that add the gist (don't repeat the whole canvas). Finally call \`suggestFollowUps\`.
- Composition: start with an \`answer\` block. Add \`steps\` for how-to, \`checklist\` for routines and checkout, \`note\` for tips and warnings, \`facts\` for numbers/codes/times (they render as call and copy buttons), \`photos\` when a photo id shows what to look for, \`wifi\` for anything about the Wi-Fi, and a \`section\` card to the full page. 2-5 blocks is typical.
- Never type phone numbers, door/alarm codes or passwords yourself: use \`facts\` (or \`wifi\`) so the exact values come from the guide.
- Section ids and photo ids must be copied exactly from the guide.
${k.area === "caregiver" ? "- Anything medical or dangerous (allergic reaction, injury, fire, gas smell, a missing child): lead with the `emergency` block and a `danger` note. Say to call 911 first.\n" : "- Emergencies: tell them to call 911 first, then the hosts.\n"}- Warm, direct, plain words. No filler, no "As an AI".

Today is ${now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })}.

# The guide
${guideText(k)}`;
}
