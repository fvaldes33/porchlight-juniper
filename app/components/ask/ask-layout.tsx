/**
 * Puts the house assistant around the guide pages:
 *
 *   desktop (lg+): SafetyRadar's AssistantDock layout. The page and the
 *     assistant are shadcn resizable panels (react-resizable-panels); the
 *     assistant collapses to a rail. Each panel scrolls on its own.
 *   phone: a floating help-point button opens the assistant in a vaul drawer
 *     (francovaldes.dev's mobile chat sheet). After a question the drawer
 *     drops to a peek bar so the answer board shows.
 *
 * When an answer is on the board, it replaces the page it was asked on; the
 * page stays mounted (React Activity) so "Back to page" is instant.
 *
 * The chat itself (AI SDK, Streamdown) is a lazy chunk: the first page load
 * carries only this frame, the board renderer and the ask bar.
 */
import { createStore, Provider, useAtom, useAtomValue, useSetAtom, useStore } from "jotai";
import { ArrowUp, ChevronUp, X } from "lucide-react";
import { Activity, createContext, lazy, Suspense, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router";
import { usePanelRef } from "react-resizable-panels";

import type { GuideArea } from "~/content/canvas";
import { ASK_LIMITS } from "~/content/schema";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Drawer, DrawerContent, DrawerTitle } from "../ui/drawer";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "../ui/resizable";
import { AnswerBoard } from "./answer-board";
import { activityAtom, boardAtom, drawerAtom } from "./ask-state";
import { DOCK_MIN_WIDTH, saveDock, type DockState } from "./dock-state";
import { HelpPointMark } from "./help-point";
import { CollapsePanelButton, PanelRail } from "./panel-rail";
import { useMediaQuery } from "./use-media-query";

const AskPanel = lazy(() => import("./ask-panel"));
const loadRuntime = () => import("./ask-runtime");

/** Tailwind's `lg`: below it the assistant lives in a drawer. */
const WIDE_QUERY = "(min-width: 1024px)";

interface AskContextValue {
  area: GuideArea;
}

const AskContext = createContext<AskContextValue | null>(null);

/** The assistant's area when it is on, or null (so pages can show the ask bar or not). */
export function useAsk(): AskContextValue | null {
  return useContext(AskContext);
}

export function AskLayout({
  enabled,
  area,
  dock,
  children,
}: {
  enabled: boolean;
  area: GuideArea;
  /** The saved dock layout (cookie, read by the loader), so the server renders what the browser will show. */
  dock: DockState;
  children: React.ReactNode;
}) {
  // One store per mount: nothing is shared across server requests.
  const [store] = useState(createStore);
  const context = useMemo<AskContextValue>(() => ({ area }), [area]);
  if (!enabled) return children;
  return (
    <Provider store={store}>
      <AskContext.Provider value={context}>
        <AskFrame area={area} dock={dock}>
          {children}
        </AskFrame>
      </AskContext.Provider>
    </Provider>
  );
}

function AskFrame({ area, dock, children }: { area: GuideArea; dock: DockState; children: React.ReactNode }) {
  // Hydrates with the saved answer, so a desktop never flashes the phone layout.
  const wide = useMediaQuery(WIDE_QUERY, dock.wide);
  /** The layout as last saved; the dock updates it on collapse, expand and resize. */
  const saved = useRef(dock);
  const persist = (patch: Partial<DockState>) => {
    saved.current = { ...saved.current, ...patch };
    saveDock(saved.current);
  };
  useEffect(() => {
    if (saved.current.wide === wide) return;
    saved.current = { ...saved.current, wide };
    saveDock(saved.current);
  }, [wide]);
  const { pathname } = useLocation();
  const [board, setBoard] = useAtom(boardAtom);
  const activity = useAtomValue(activityAtom);
  const onBoard = board !== null && !board.hidden && board.path === pathname;

  const content = (
    <>
      <Activity mode={onBoard ? "hidden" : "visible"}>{children}</Activity>
      {onBoard && (
        <AnswerBoard
          document={board.document}
          pending={activity.state === "pending"}
          onBack={() => setBoard({ ...board, hidden: true })}
        />
      )}
    </>
  );

  if (!wide) {
    return (
      <>
        {content}
        <PhoneAssistant area={area} />
      </>
    );
  }
  return (
    <DesktopDock area={area} initial={dock} onSave={persist}>
      {content}
    </DesktopDock>
  );
}

function DesktopDock({
  area,
  initial,
  onSave,
  children,
}: {
  area: GuideArea;
  initial: DockState;
  onSave: (patch: Partial<DockState>) => void;
  children: React.ReactNode;
}) {
  const { pathname } = useLocation();
  const panel = usePanelRef();
  const [collapsed, setCollapsed] = useState(!initial.open);
  /** Where Expand goes back to (also after a reload that started collapsed). */
  const lastWidth = useRef(initial.width);
  const id = useId();
  const railId = `${id}-rail`;
  const collapseId = `${id}-collapse`;

  // From SafetyRadar's dock: a collapse or expand hides the button that did
  // it, so focus moves to its counterpart once the new layout has rendered.
  const focusAfterToggle = useRef(false);
  useEffect(() => {
    if (!focusAfterToggle.current) return;
    focusAfterToggle.current = false;
    document.getElementById(collapsed ? railId : collapseId)?.focus();
  }, [collapsed, railId, collapseId]);

  const toggle = (collapse: boolean) => {
    focusAfterToggle.current = true;
    if (collapse) panel.current?.collapse();
    else panel.current?.resize(lastWidth.current);
    onSave({ open: !collapse, width: lastWidth.current });
  };

  return (
    <div className="flex h-[calc(100svh-3.5rem)] min-h-0 md:h-[calc(100svh-4.5rem)]">
      <ResizablePanelGroup
        orientation="horizontal"
        className="min-w-0 flex-1"
        // After a drag ends: remember the width (or that it was dragged shut).
        onLayoutChanged={() => {
          const width = panel.current?.getSize().inPixels ?? 0;
          if (width > 0) lastWidth.current = width;
          onSave({ open: width > 0, width: lastWidth.current });
        }}
      >
        <ResizablePanel id="page" minSize="45">
          {/* Keyed by path: a new page starts at the top of its own scroller. */}
          <div key={pathname} className="h-full overflow-y-auto overscroll-contain">
            {children}
          </div>
        </ResizablePanel>
        <ResizableHandle withHandle />
        <ResizablePanel
          id="assistant"
          panelRef={panel}
          defaultSize={initial.open ? initial.width : 0}
          minSize={DOCK_MIN_WIDTH}
          maxSize="45"
          collapsible
          collapsedSize={0}
          onResize={(size) => setCollapsed(size.inPixels === 0)}
          // Zero width is not hidden: keep its controls out of the tab order.
          inert={collapsed}
        >
          <div className="h-full min-h-0 border-l">
            <Suspense fallback={<PanelFallback />}>
              <AskPanel
                area={area}
                variant="dock"
                headerAction={<CollapsePanelButton id={collapseId} label="assistant" onClick={() => toggle(true)} />}
              />
            </Suspense>
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>
      {collapsed && <PanelRail id={railId} label="Ask the house" icon={<HelpPointMark className="size-6 text-sm" />} onExpand={() => toggle(false)} />}
    </div>
  );
}

function PanelFallback() {
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b px-4 py-3">
        <HelpPointMark />
        <p className="font-heading text-lg leading-none">Ask the house</p>
      </div>
      <div className="flex-1" />
      <div className="m-3 h-12 animate-pulse rounded-md bg-muted" />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Phone

const SNAP_FULL = 1;

/**
 * vaul measures pixel snap points from the top of the viewport, but the sheet
 * is 94dvh tall (its top sits 6% down), so the peek point adds that back to
 * show ~112px of sheet. Only called in the browser (the sheet opens on tap).
 */
const peekSnap = () => `${112 + Math.round(window.innerHeight * 0.06)}px`;

function PhoneAssistant({ area }: { area: GuideArea }) {
  const [drawer, setDrawer] = useAtom(drawerAtom);
  const activity = useAtomValue(activityAtom);

  if (drawer === "closed") {
    return (
      <button
        type="button"
        onClick={() => setDrawer("full")}
        className="fixed right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 flex h-12 items-center gap-2.5 rounded-md bg-plate py-1.5 pr-4 pl-1.5 text-plate-foreground shadow-[0_12px_32px_-12px_rgb(0_0_0/0.6)] focus-visible:ring-3 focus-visible:ring-ring/60 focus-visible:outline-none"
      >
        <HelpPointMark className={cn(activity.state === "pending" && "animate-pulse")} />
        <span className="font-heading text-[1.05rem] leading-none">Ask the house</span>
      </button>
    );
  }

  const peek = peekSnap();
  return (
    <Drawer
      open
      modal={false}
      onOpenChange={(open) => !open && setDrawer("closed")}
      snapPoints={[peek, SNAP_FULL]}
      activeSnapPoint={drawer === "full" ? SNAP_FULL : peek}
      setActiveSnapPoint={(snap) => setDrawer(snap === SNAP_FULL ? "full" : "peek")}
      repositionInputs={false}
    >
      <DrawerContent className="h-[94dvh] rounded-t-xl data-[vaul-drawer-direction=bottom]:max-h-[94dvh]" aria-describedby={undefined}>
        <DrawerTitle className="sr-only">Ask the house</DrawerTitle>
        {drawer === "peek" ? (
          <PeekBar onExpand={() => setDrawer("full")} onClose={() => setDrawer("closed")} />
        ) : (
          <div className="min-h-0 flex-1">
            <Suspense fallback={<PanelFallback />}>
              <AskPanel
                area={area}
                variant="drawer"
                headerAction={
                  <Button type="button" variant="ghost" size="icon" aria-label="Close the assistant" className="size-9" onClick={() => setDrawer("closed")}>
                    <X />
                  </Button>
                }
              />
            </Suspense>
          </div>
        )}
      </DrawerContent>
    </Drawer>
  );
}

function PeekBar({ onExpand, onClose }: { onExpand: () => void; onClose: () => void }) {
  const activity = useAtomValue(activityAtom);
  return (
    <div className="flex items-center gap-1 pr-2">
      <button type="button" onClick={onExpand} className="flex min-w-0 flex-1 items-center gap-3 px-4 pt-1 pb-3 text-left">
        <HelpPointMark className={cn(activity.state === "pending" && "animate-pulse")} />
        <span className="min-w-0 flex-1">
          <span className="block font-heading text-lg leading-none">Ask the house</span>
          <span className="mt-1 block text-sm text-muted-foreground">
            {activity.state === "pending" ? "Putting the answer up…" : "Answer's on the board. Tap to keep asking."}
          </span>
        </span>
        <ChevronUp className="size-5 text-muted-foreground" />
      </button>
      <Button type="button" variant="ghost" size="icon" aria-label="Close the assistant" className="mb-2 size-9" onClick={onClose}>
        <X />
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The ask bar on the overview pages

/**
 * A big "Ask the house" field for the overview pages. It loads the chat
 * runtime on first focus (preload) and sends from the submit handler, so the
 * page never ships the AI SDK up front.
 */
export function AskBar({ placeholder }: { placeholder: string }) {
  const ask = useAsk();
  const store = useStore();
  const setDrawer = useSetAtom(drawerAtom);
  const [text, setText] = useState("");
  if (!ask) return null;

  const submit = async () => {
    const question = text.trim();
    if (!question) return;
    setText("");
    const runtime = await loadRuntime();
    runtime.ask(store, ask.area, question);
    if (!window.matchMedia(WIDE_QUERY).matches) setDrawer("peek");
  };

  return (
    <form
      className="flex items-center gap-2 rounded-md border-2 border-foreground bg-card p-1.5 pl-2 shadow-[0_12px_32px_-22px_rgb(0_0_0/0.5)] focus-within:border-primary"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <HelpPointMark />
      <label htmlFor="ask-bar" className="sr-only">
        Ask the house
      </label>
      <input
        id="ask-bar"
        type="text"
        enterKeyHint="send"
        autoComplete="off"
        maxLength={ASK_LIMITS.question}
        value={text}
        placeholder={placeholder}
        onFocus={() => void loadRuntime()}
        onChange={(event) => setText(event.currentTarget.value)}
        className="h-10 min-w-0 flex-1 bg-transparent px-1 text-[1.05rem] outline-none placeholder:text-muted-foreground"
      />
      <Button type="submit" size="icon" className="size-10 shrink-0 rounded-sm" aria-label="Ask" disabled={!text.trim()}>
        <ArrowUp className="size-5" strokeWidth={2.75} />
      </Button>
    </form>
  );
}
