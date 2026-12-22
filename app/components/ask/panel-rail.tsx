/**
 * From SafetyRadar's editor assistant: the collapse button in a side panel's
 * header, and the 40px rail a collapsed panel leaves behind (its name written
 * vertically; every part of it opens the panel again).
 */
import { PanelRightClose, PanelRightOpen } from "lucide-react";

import { Button } from "../ui/button";

export function CollapsePanelButton({ id, label, onClick }: { id: string; label: string; onClick: () => void }) {
  return (
    <Button id={id} size="icon" variant="ghost" className="size-8 text-muted-foreground" aria-label={`Collapse ${label}`} title={`Collapse ${label}`} onClick={onClick}>
      <PanelRightClose className="size-4" />
    </Button>
  );
}

export function PanelRail({ id, label, icon, onExpand }: { id: string; label: string; icon: React.ReactNode; onExpand: () => void }) {
  return (
    <button
      id={id}
      type="button"
      aria-label={`Expand ${label}`}
      title={`Expand ${label}`}
      onClick={onExpand}
      className="group flex w-11 shrink-0 flex-col items-center gap-3 border-l bg-muted/30 py-3 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
    >
      <PanelRightOpen className="size-4" />
      <span aria-hidden="true" className="opacity-80 group-hover:opacity-100">
        {icon}
      </span>
      <span aria-hidden="true" className="sign-label mt-1 text-[0.62rem] [writing-mode:vertical-rl]">
        {label}
      </span>
    </button>
  );
}
