/**
 * The chat composer, modelled on SafetyRadar's editor assistant: Enter sends,
 * Shift+Enter breaks the line, Stop replaces Send while it answers. Shared by
 * the house assistant and the setup interview.
 */
import { ArrowUp, Square } from "lucide-react";
import { useState } from "react";

import { Button } from "../ui/button";

export function Composer({
  busy,
  onSend,
  onStop,
  label,
  placeholder,
  maxLength,
}: {
  busy: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
  label: string;
  placeholder: string;
  maxLength: number;
}) {
  const [text, setText] = useState("");
  const submit = () => {
    if (!text.trim() || busy) return;
    onSend(text);
    setText("");
  };
  return (
    <form
      className="shrink-0 border-t p-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="flex items-end gap-2 rounded-md border bg-card p-1.5 pl-3 focus-within:ring-3 focus-within:ring-ring/40">
        <textarea
          aria-label={label}
          placeholder={placeholder}
          rows={1}
          maxLength={maxLength}
          value={text}
          onChange={(event) => setText(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
          className="field-sizing-content max-h-32 min-h-9 flex-1 resize-none bg-transparent py-1.5 text-[0.95rem] outline-none placeholder:text-muted-foreground"
        />
        {busy ? (
          <Button type="button" size="icon" variant="outline" className="size-9 shrink-0 rounded-sm" aria-label="Stop" onClick={onStop}>
            <Square className="size-3.5 fill-current" />
          </Button>
        ) : (
          <Button type="submit" size="icon" className="size-9 shrink-0 rounded-sm" aria-label="Send" disabled={!text.trim()}>
            <ArrowUp className="size-4" strokeWidth={2.75} />
          </Button>
        )}
      </div>
    </form>
  );
}
