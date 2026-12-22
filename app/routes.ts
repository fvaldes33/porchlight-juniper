import { type RouteConfig, index, layout, route } from "@react-router/dev/routes";

export default [
  // Docs-style shell (shadcn Sidebar) around the guest + caregiver guides.
  layout("routes/guide-layout.tsx", [
    index("routes/home.tsx"), // Guest overview + Wi-Fi
    route("section/:id", "routes/guest-section.tsx"),
    // PIN-gated. The layout owns the unlock/lock action and the session check.
    route("caregiver", "routes/caregiver.tsx", [
      index("routes/caregiver-overview.tsx"),
      route("section/:id", "routes/caregiver-section.tsx"),
    ]),
  ]),
  // "Ask the house" assistant: guest (knows the guest guide) and caregiver
  // (knows both, after the caregiver PIN; under /caregiver for its cookie).
  route("ask", "routes/ask.ts"),
  route("caregiver/ask", "routes/caregiver-ask.ts"),
  // Section photos, one resource route per guide, each with that guide's access rule.
  route("media/:id", "routes/media.ts"),
  route("caregiver/media/:id", "routes/caregiver-media.ts"),
  route("admin/media/:id", "routes/admin-media.ts"),
  // The editor's assistant: proposes edits to the draft (admin session; saves nothing).
  route("admin/assist", "routes/admin-assist.ts"),
  // The setup interview: streams a draft back as the admin answers (admin session; saves nothing).
  route("admin/interview", "routes/admin-interview.ts"),
  // Live content editor behind ADMIN_PIN. Deliberately outside the guide
  // layout so a locked /admin never loads any guide content.
  route("admin", "routes/admin.tsx"),
] satisfies RouteConfig;
