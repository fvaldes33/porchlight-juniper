/**
 * The section-body editor: Tiptap on top of the Markdown the guide stores.
 * The form value stays a Markdown string (what R2, the zod schemas, the
 * assistants and the guide renderer all read); only this control knows about
 * the document model. Loaded lazily from sections-editor.tsx, so the editor
 * code ships only to an admin who opens a section.
 *
 * Bound like any FormControl child: `value`/`onChange`/`onBlur` from
 * react-hook-form, `id`/`aria-*` from FormControl. The editable area is a
 * <div>, which a <label for> can't name, so the label text comes in as
 * `aria-label`.
 */
import { useEffect, useId, useImperativeHandle, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import {
  Bold,
  Heading2,
  Heading3,
  Italic,
  Link as LinkIcon,
  List,
  ListChecks,
  ListOrdered,
  type LucideIcon,
} from "lucide-react";

import { safeHref } from "~/lib/safe-url";
import { cn } from "~/lib/utils";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "../../ui/popover";
import { Toggle } from "../../ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../ui/tooltip";
import { bodyExtensions } from "./extensions";
import { BodyEditorFrame } from "./frame";

export interface BodyEditorProps {
  value: string;
  onChange: (markdown: string) => void;
  onBlur?: () => void;
  /** react-hook-form focuses the field through this when its save is refused. */
  ref?: Ref<{ focus: () => void }>;
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
}

const CONTENT_CLASS =
  "prose-guide prose-editor max-w-none min-h-40 px-4 py-3 text-base outline-none md:text-[0.95rem]";

export default function BodyEditor({
  value,
  onChange,
  onBlur,
  ref,
  placeholder = "Write this section…",
  disabled = false,
  id,
  "aria-label": ariaLabel,
  "aria-describedby": describedBy,
  "aria-invalid": invalid,
}: BodyEditorProps) {
  // The callbacks change every render; the editor is created once.
  const onChangeRef = useRef(onChange);
  const onBlurRef = useRef(onBlur);
  useEffect(() => {
    onChangeRef.current = onChange;
    onBlurRef.current = onBlur;
  });
  // The Markdown this editor last loaded or wrote. Loading normalizes the text
  // (blank lines, table padding), so comparing with the editor's own output
  // would reload a value that hasn't changed.
  const lastValue = useRef(value);

  const editor = useEditor({
    extensions: bodyExtensions({ placeholder }),
    content: value,
    contentType: "markdown",
    editable: !disabled,
    // No editor during SSR: the page renders the frame and hydrates into it.
    immediatelyRender: false,
    onUpdate: ({ editor: current }) => {
      const markdown = current.getMarkdown();
      lastValue.current = markdown;
      onChangeRef.current(markdown);
    },
    onBlur: () => onBlurRef.current?.(),
    // Labelled properly by the effect below; the class is here so the first paint has it.
    editorProps: { attributes: { class: CONTENT_CLASS } },
  });

  useImperativeHandle(ref, () => ({ focus: () => editor?.commands.focus() }), [editor]);

  // A value from outside (the assistant's draft, a reset after save): load it
  // without emitting an update, since loading isn't an edit.
  useEffect(() => {
    if (!editor || value === lastValue.current) return;
    lastValue.current = value;
    editor.commands.setContent(value, { contentType: "markdown", emitUpdate: false });
  }, [editor, value]);

  useEffect(() => {
    editor?.setEditable(!disabled, false);
  }, [editor, disabled]);

  // ProseMirror reads the editable element's attributes from its options:
  // push the labelling in, and again when an error comes or goes.
  useEffect(() => {
    if (!editor) return;
    const attributes: Record<string, string> = {
      class: CONTENT_CLASS,
      role: "textbox",
      "aria-multiline": "true",
    };
    if (id) attributes.id = id;
    if (ariaLabel) attributes["aria-label"] = ariaLabel;
    if (describedBy) attributes["aria-describedby"] = describedBy;
    if (invalid) attributes["aria-invalid"] = "true";
    editor.setOptions({ editorProps: { attributes } });
  }, [editor, id, ariaLabel, describedBy, invalid]);

  return (
    <div
      className={cn(
        "overflow-hidden rounded-lg border border-input bg-background transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30",
        invalid && "border-destructive ring-3 ring-destructive/20",
        disabled && "opacity-50",
      )}
    >
      {editor ? (
        <>
          <Toolbar editor={editor} disabled={disabled} />
          <EditorContent editor={editor} className="max-h-[32rem] overflow-y-auto" />
        </>
      ) : (
        <BodyEditorFrame />
      )}
    </div>
  );
}

interface ToolbarState {
  h2: boolean;
  h3: boolean;
  bold: boolean;
  italic: boolean;
  bullets: boolean;
  numbers: boolean;
  checklist: boolean;
  link: boolean;
}

function Toolbar({ editor, disabled }: { editor: Editor; disabled: boolean }) {
  // Re-render the toolbar only when one of these flips, not on every keystroke.
  const active = useEditorState<ToolbarState>({
    editor,
    selector: ({ editor: current }) => ({
      h2: current.isActive("heading", { level: 2 }),
      h3: current.isActive("heading", { level: 3 }),
      bold: current.isActive("bold"),
      italic: current.isActive("italic"),
      bullets: current.isActive("bulletList"),
      numbers: current.isActive("orderedList"),
      checklist: current.isActive("taskList"),
      link: current.isActive("link"),
    }),
  });
  const chain = () => editor.chain().focus();

  return (
    <div
      role="toolbar"
      aria-label="Formatting"
      className="flex min-h-10 flex-wrap items-center gap-0.5 border-b border-input bg-muted/40 px-1.5 py-1"
    >
      <ToolButton icon={Heading2} label="Heading" shortcut="##" pressed={active.h2} disabled={disabled} onPress={() => chain().toggleHeading({ level: 2 }).run()} />
      <ToolButton icon={Heading3} label="Subheading" shortcut="###" pressed={active.h3} disabled={disabled} onPress={() => chain().toggleHeading({ level: 3 }).run()} />
      <ToolDivider />
      <ToolButton icon={Bold} label="Bold" shortcut="⌘B" pressed={active.bold} disabled={disabled} onPress={() => chain().toggleBold().run()} />
      <ToolButton icon={Italic} label="Italic" shortcut="⌘I" pressed={active.italic} disabled={disabled} onPress={() => chain().toggleItalic().run()} />
      <ToolDivider />
      <ToolButton icon={List} label="Bulleted list" shortcut="-" pressed={active.bullets} disabled={disabled} onPress={() => chain().toggleBulletList().run()} />
      <ToolButton icon={ListOrdered} label="Numbered list" shortcut="1." pressed={active.numbers} disabled={disabled} onPress={() => chain().toggleOrderedList().run()} />
      <ToolButton icon={ListChecks} label="Checklist" shortcut="[ ]" pressed={active.checklist} disabled={disabled} onPress={() => chain().toggleTaskList().run()} />
      <ToolDivider />
      <LinkControl editor={editor} active={active.link} disabled={disabled} />
    </div>
  );
}

function ToolDivider() {
  return <span aria-hidden="true" className="mx-1 h-5 w-px bg-border" />;
}

interface ToolButtonProps {
  icon: LucideIcon;
  label: string;
  /** The Markdown or keyboard shortcut, shown in the tooltip. */
  shortcut?: string;
  pressed: boolean;
  disabled: boolean;
  onPress: () => void;
}

function ToolButton({ icon: Icon, label, shortcut, pressed, disabled, onPress }: ToolButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Toggle
          size="sm"
          aria-label={label}
          pressed={pressed}
          disabled={disabled}
          onPressedChange={onPress}
          className="data-[state=on]:bg-foreground data-[state=on]:text-background"
        >
          <Icon />
        </Toggle>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {label}
        {shortcut ? <kbd className="ml-1 font-mono opacity-70">{shortcut}</kbd> : null}
      </TooltipContent>
    </Tooltip>
  );
}

function LinkControl({ editor, active, disabled }: { editor: Editor; active: boolean; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [href, setHref] = useState("");
  const [refused, setRefused] = useState(false);
  const inputId = useId();
  const refusedId = `${inputId}-refused`;

  const onOpenChange = (next: boolean) => {
    if (next) {
      setHref((editor.getAttributes("link").href as string | undefined) ?? "");
      setRefused(false);
    }
    setOpen(next);
  };

  const apply = () => {
    const url = href.trim();
    if (url === "") {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      setOpen(false);
      return;
    }
    if (safeHref(url) === "") {
      setRefused(true);
      return;
    }
    editor.chain().focus().extendMarkRange("link").setLink({ href: url }).run();
    setOpen(false);
  };

  const remove = () => {
    editor.chain().focus().extendMarkRange("link").unsetLink().run();
    setOpen(false);
  };

  // Enter saves the link instead of reaching the admin form.
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    apply();
  };

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Toggle
              size="sm"
              aria-label="Link"
              pressed={active}
              disabled={disabled}
              className="data-[state=on]:bg-foreground data-[state=on]:text-background"
            >
              <LinkIcon />
            </Toggle>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">Link</TooltipContent>
      </Tooltip>
      <PopoverContent align="start" className="w-80 gap-2 p-3">
        <label htmlFor={inputId} className="text-xs font-semibold tracking-wide uppercase">
          Link to
        </label>
        <Input
          id={inputId}
          value={href}
          onChange={(event) => {
            setHref(event.target.value);
            setRefused(false);
          }}
          onKeyDown={onKeyDown}
          placeholder="https://… or tel:… or mailto:…"
          aria-invalid={refused || undefined}
          aria-describedby={refused ? refusedId : undefined}
          inputMode="url"
          autoComplete="off"
        />
        {refused ? (
          <p id={refusedId} className="text-xs font-medium text-destructive">
            Guides only link to web pages, phone numbers and email addresses.
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          {active ? (
            <Button type="button" variant="ghost" size="sm" onClick={remove}>
              Remove
            </Button>
          ) : null}
          <Button type="button" size="sm" onClick={apply}>
            {active ? "Update" : "Add link"}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
