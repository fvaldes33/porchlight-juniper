/**
 * Documentation-style app shell: shadcn Sidebar (variant="inset") on the left,
 * the page in a SidebarInset with a slim sticky header (SidebarTrigger +
 * breadcrumb). On phones the sidebar becomes the shadcn Sheet drawer.
 *
 * Link rules (cookie paths):
 *   - Guest pages use client-side <Link>s (no cookies involved).
 *   - Caregiver and /admin links are full document loads (`reloadDocument`),
 *     because their session cookies are scoped to Path=/caregiver and
 *     Path=/admin and are NOT sent with React Router's `/caregiver.data` /
 *     `/admin.data` client-side requests.
 *
 * Caregiver section titles only exist in props after the caregiver loader
 * verified the session cookie; before that the group shows a single locked
 * link.
 */
import {
  BookOpenText,
  Compass,
  House,
  KeyRound,
  Lock,
  LockKeyhole,
  PencilLine,
  QrCode,
  Settings2,
  ShieldAlert,
  Wifi,
} from "lucide-react";
import { Fragment } from "react";
import { Link, useLocation } from "react-router";

import type { SectionLink } from "~/content/schema";
import { withContentKeys } from "~/lib/keys";
import { iconFor } from "./section-icon";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "./ui/breadcrumb";
import { Separator } from "./ui/separator";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "./ui/sidebar";

export type CaregiverNav =
  | { state: "off" }
  | { state: "locked" }
  | { state: "unlocked"; title: string; sections: SectionLink[] };

/** The /admin views (only listed in the sidebar once the editor is unlocked). */
export type AdminView = "edit" | "stays" | "sign" | "settings" | "setup" | "interview";

export interface Crumb {
  label: string;
  href?: string;
  reloadDocument?: boolean;
}

export interface AppShellProps {
  /** Guest nav (titles only). Omitted on /admin so a locked editor loads no guide data. */
  guest?: { title: string; sections: SectionLink[] };
  caregiver: CaregiverNav;
  crumbs: Crumb[];
  /** On an unlocked /admin: the current view, and the other views get sidebar links. */
  adminView?: AdminView;
  /** Setup isn't finished: the sidebar offers only the wizard. */
  setupInProgress?: boolean;
  defaultOpen?: boolean;
  children: React.ReactNode;
}

export function AppShell({
  guest,
  caregiver,
  crumbs,
  adminView,
  setupInProgress = false,
  defaultOpen = true,
  children,
}: AppShellProps) {
  return (
    <SidebarProvider defaultOpen={defaultOpen}>
      <AppSidebar guest={guest} caregiver={caregiver} adminView={adminView} setupInProgress={setupInProgress} />
      <SidebarInset className="min-w-0">
        <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b border-border/60 bg-background/85 px-3 backdrop-blur-md supports-[backdrop-filter]:bg-background/70 md:rounded-t-xl md:px-4">
          <SidebarTrigger className="-ml-1 size-9 md:size-8" />
          <Separator
            orientation="vertical"
            className="mr-1 data-[orientation=vertical]:h-4"
          />
          <Breadcrumb className="min-w-0">
            <BreadcrumbList className="flex-nowrap">
              {withContentKeys(crumbs, (c) => c.label).map(({ key, item: crumb }, i) => {
                const last = i === crumbs.length - 1;
                return (
                  <Fragment key={key}>
                    {i > 0 && <BreadcrumbSeparator />}
                    <BreadcrumbItem
                      className={
                        last ? "min-w-0" : "shrink-0"
                      }
                    >
                      {last || !crumb.href ? (
                        <BreadcrumbPage className="truncate">
                          {crumb.label}
                        </BreadcrumbPage>
                      ) : (
                        <BreadcrumbLink asChild>
                          <Link
                            to={crumb.href}
                            reloadDocument={crumb.reloadDocument}
                          >
                            {crumb.label}
                          </Link>
                        </BreadcrumbLink>
                      )}
                    </BreadcrumbItem>
                  </Fragment>
                );
              })}
            </BreadcrumbList>
          </Breadcrumb>
        </header>
        <div className="flex-1">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}

const ADMIN_LINKS: { view: AdminView; href: string; label: string; icon: typeof PencilLine }[] = [
  { view: "edit", href: "/admin", label: "Edit guide", icon: PencilLine },
  { view: "stays", href: "/admin?view=stays", label: "Stays", icon: KeyRound },
  { view: "sign", href: "/admin?view=sign", label: "Welcome sign", icon: QrCode },
  { view: "settings", href: "/admin?view=settings", label: "Settings", icon: Settings2 },
];
const SETUP_LINKS: typeof ADMIN_LINKS = [{ view: "setup", href: "/admin?view=setup", label: "Setup", icon: Compass }];

function AppSidebar({
  guest,
  caregiver,
  adminView,
  setupInProgress,
}: Pick<AppShellProps, "guest" | "caregiver" | "adminView" | "setupInProgress">) {
  const { pathname } = useLocation();
  const { isMobile, setOpenMobile } = useSidebar();
  // Close the mobile drawer when a link is chosen (event handler, not an effect).
  const closeMobile = () => {
    if (isMobile) setOpenMobile(false);
  };

  const onCaregiver =
    pathname === "/caregiver" || pathname.startsWith("/caregiver/");

  return (
    <Sidebar variant="inset" collapsible="offcanvas">
      <SidebarHeader className="pt-3">
        {/* Plain link (not SidebarMenuButton) so a long guide title can wrap to two lines. */}
        <Link
          to="/"
          prefetch="intent"
          onClick={closeMobile}
          className="flex items-center gap-2.5 rounded-lg p-2 outline-hidden ring-sidebar-ring transition-colors hover:bg-sidebar-accent focus-visible:ring-2"
        >
          <span className="grid size-10 shrink-0 place-items-center rounded-sm bg-sidebar-primary text-sidebar-primary-foreground">
            <House className="size-5" strokeWidth={2.5} aria-hidden="true" />
          </span>
          <span className="flex min-w-0 flex-col gap-1 leading-tight">
            <span className="line-clamp-2 font-heading text-[1.15rem] leading-[1.05]">{guest?.title ?? "Home Guide"}</span>
            <span className="sign-label truncate text-[0.62rem] text-sidebar-foreground/55">House guide</span>
          </span>
        </Link>
      </SidebarHeader>

      <SidebarContent className="gap-1 pt-1">
        <SidebarGroup>
          <SidebarGroupLabel>Guest Guide</SidebarGroupLabel>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton asChild isActive={pathname === "/"}>
                <Link to="/" prefetch="intent" onClick={closeMobile}>
                  <Wifi />
                  <span>Overview &amp; Wi-Fi</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
            {guest?.sections.map((s) => {
              const Icon = iconFor(s.icon);
              const href = `/section/${s.id}`;
              return (
                <SidebarMenuItem key={s.id}>
                  <SidebarMenuButton asChild isActive={pathname === href}>
                    <Link to={href} prefetch="intent" onClick={closeMobile}>
                      <Icon />
                      <span>{s.title}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        </SidebarGroup>

        {caregiver.state === "off" ? null : (
          <SidebarGroup>
            <SidebarGroupLabel>Caregiver</SidebarGroupLabel>
            <SidebarMenu>
              {caregiver.state === "unlocked" ? (
                <>
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      asChild
                      isActive={pathname === "/caregiver"}
                    >
                      <a href="/caregiver">
                        <ShieldAlert />
                        <span>Overview &amp; Emergency</span>
                      </a>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  {caregiver.sections.map((s) => {
                    const Icon = iconFor(s.icon);
                    const href = `/caregiver/section/${s.id}`;
                    return (
                      <SidebarMenuItem key={s.id}>
                        <SidebarMenuButton asChild isActive={pathname === href}>
                          <a href={href}>
                            <Icon />
                            <span>{s.title}</span>
                          </a>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    );
                  })}
                </>
              ) : (
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={onCaregiver}>
                    <a href="/caregiver">
                      <BookOpenText />
                      <span>Caregiver guide</span>
                    </a>
                  </SidebarMenuButton>
                  <SidebarMenuBadge
                    aria-label="Locked"
                    title="Locked: PIN required"
                  >
                    <LockKeyhole className="size-3.5" />
                  </SidebarMenuBadge>
                </SidebarMenuItem>
              )}
            </SidebarMenu>
          </SidebarGroup>
        )}
      </SidebarContent>

      <SidebarFooter className="pb-3">
        <SidebarGroupLabel className="px-2">Manage</SidebarGroupLabel>
        <SidebarMenu>
          {caregiver.state === "unlocked" && (
            <SidebarMenuItem>
              {/* Native form post (full document): /caregiver action, intent=lock. */}
              <form method="post" action="/caregiver">
                <input type="hidden" name="intent" value="lock" />
                <SidebarMenuButton type="submit">
                  <Lock />
                  <span>Lock caregiver guide</span>
                </SidebarMenuButton>
              </form>
            </SidebarMenuItem>
          )}
          {adminView ? (
            (setupInProgress ? SETUP_LINKS : ADMIN_LINKS).map(({ view, href, label, icon: Icon }) => (
              <SidebarMenuItem key={view}>
                <SidebarMenuButton asChild isActive={adminView === view || (view === "setup" && adminView === "interview")}>
                  <a href={href}>
                    <Icon />
                    <span>{label}</span>
                  </a>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))
          ) : (
            <SidebarMenuItem>
              <SidebarMenuButton asChild isActive={pathname === "/admin"}>
                <a href="/admin">
                  <PencilLine />
                  <span>Edit guide</span>
                </a>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
