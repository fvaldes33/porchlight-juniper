/**
 * Fills the model's canvas pointers with real guide data (see
 * app/content/canvas.ts). Anything that doesn't resolve against the guide the
 * asker may read is dropped and reported back to the model, so it can fix
 * the id and try again.
 */
import type { CanvasBlock, CanvasDocument, CanvasRequest, ResolvedPhoto } from "~/content/canvas";
import { knownSections, type HouseKnowledge } from "./knowledge.server";

export interface ResolvedCanvas {
  document: CanvasDocument;
  problems: string[];
}

const norm = (s: string) => s.trim().toLowerCase();

export function resolveCanvas(request: CanvasRequest, k: HouseKnowledge): ResolvedCanvas {
  const sections = knownSections(k);
  const photos = new Map<string, ResolvedPhoto>();
  for (const { section, mediaBase } of sections.values()) {
    for (const img of section.images ?? []) photos.set(img.id, { ...img, src: `${mediaBase}/${img.id}` });
  }

  const problems: string[] = [];
  const blocks: CanvasBlock[] = [];
  for (const block of request.blocks) {
    switch (block.type) {
      case "answer":
      case "steps":
      case "checklist":
      case "note":
        blocks.push(block);
        break;
      case "wifi": {
        const { network, password, note } = k.guest.wifi;
        blocks.push({ type: "wifi", network, password, ...(note ? { note } : {}) });
        break;
      }
      case "facts": {
        const known = sections.get(block.section);
        if (!known) {
          problems.push(`facts: no section "${block.section}"`);
          break;
        }
        const all = known.section.quickFacts ?? [];
        const wanted = new Set(block.labels?.map(norm));
        const facts = wanted.size ? all.filter((f) => wanted.has(norm(f.label))) : all;
        if (facts.length === 0) {
          problems.push(`facts: section "${block.section}" has no matching facts${wanted.size ? ` for ${JSON.stringify(block.labels)}` : ""}`);
          break;
        }
        blocks.push({ type: "facts", title: known.section.title, href: known.href, facts });
        break;
      }
      case "photos": {
        const found = block.ids.map((id) => photos.get(id.trim())).filter((p): p is ResolvedPhoto => p !== undefined);
        const missing = block.ids.filter((id) => !photos.has(id.trim()));
        if (missing.length) problems.push(`photos: unknown ids ${JSON.stringify(missing)}`);
        if (found.length) blocks.push({ type: "photos", photos: found });
        break;
      }
      case "section": {
        const known = sections.get(block.section);
        if (!known) {
          problems.push(`section: no section "${block.section}"`);
          break;
        }
        const { id, title, summary, icon } = known.section;
        blocks.push({ type: "section", id, title, href: known.href, ...(summary ? { summary } : {}), ...(icon ? { icon } : {}) });
        break;
      }
      case "emergency": {
        if (!k.caregiver) {
          problems.push("emergency: only available in the caregiver guide");
          break;
        }
        const { emergencyAddress, emergencyNote } = k.caregiver;
        blocks.push({ type: "emergency", ...(emergencyAddress ? { address: emergencyAddress } : {}), ...(emergencyNote ? { note: emergencyNote } : {}) });
        break;
      }
    }
  }
  return { document: { title: request.title, blocks }, problems };
}
