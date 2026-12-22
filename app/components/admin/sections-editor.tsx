/**
 * Dynamic section management for one guide, on react-hook-form field arrays:
 * add (`append`), delete (`remove`) and reorder (`move`) sections and their
 * quick facts. Reordering uses @dnd-kit with the field-array ids as sortable
 * ids (pointer + keyboard: focus a grip handle, Space to lift, arrow keys to
 * move, Space to drop); move up/down buttons are a fallback for sections.
 *
 * Each row subscribes only to its own slice of the form (useWatch /
 * useFormState by path), so typing in one section doesn't re-render the rest.
 */
import { lazy, memo, Suspense, useCallback, useId, useState } from "react";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useMounted } from "@mantine/hooks";
import { ArrowDown, ArrowUp, ChevronDown, GripVertical, Plus, Trash2, WandSparkles, X } from "lucide-react";
import { get, useFieldArray, useFormContext, useFormState, useWatch } from "react-hook-form";

import { ICON_LABELS, ICON_NAMES } from "~/content/icons";
import { LIMITS } from "~/content/schema";
import { cn } from "~/lib/utils";
import { SectionIcon, iconElement } from "../section-icon";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "../ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { emptyFact, emptySection, slugify, uniqueId, type AdminFormValues, type GuideTab } from "./draft";
import { TextField } from "./field";
import { PhotosEditor } from "./photos-editor";
import { BodyEditorFrame } from "./rich-text/frame";

// The editor (Tiptap + ProseMirror) loads the first time a section opens.
const BodyEditor = lazy(() => import("./rich-text/body-editor"));

function BodyEditorLoading() {
  return (
    <div className="overflow-hidden rounded-lg border border-input">
      <BodyEditorFrame />
    </div>
  );
}

type DndSensors = ReturnType<typeof useSensors>;

function useSortableSensors(): DndSensors {
  return useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
}

/** Field-array-level message (e.g. "At most 40 sections"), from zod on either side. */
function ListError({ name }: { name: `${GuideTab}.sections` | `${GuideTab}.sections.${number}.quickFacts` }) {
  const { errors } = useFormState<AdminFormValues>({ name });
  const error = get(errors, name) as { message?: string; root?: { message?: string } } | undefined;
  const message = error?.root?.message ?? error?.message;
  return message ? <p className="text-sm font-medium text-destructive">{message}</p> : null;
}

export function SectionsEditor({ guide }: { guide: GuideTab }) {
  const { control, getValues } = useFormContext<AdminFormValues>();
  const { fields, append, move, remove } = useFieldArray({ control, name: `${guide}.sections` });
  const sensors = useSortableSensors();
  // Sections added after the editor mounted start expanded; SSR/hydration render them all collapsed.
  const mounted = useMounted();
  const count = fields.length;

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = fields.findIndex((f) => f.id === active.id);
    const to = fields.findIndex((f) => f.id === over.id);
    if (from !== -1 && to !== -1) move(from, to);
  };

  const onMove = useCallback(
    (index: number, delta: -1 | 1) => {
      const to = index + delta;
      if (to >= 0 && to < count) move(index, to);
    },
    [count, move],
  );

  const onRemove = useCallback(
    (index: number) => {
      const title = getValues(`${guide}.sections.${index}.title`);
      if (!window.confirm(`Delete the section "${title || "Untitled"}"? This takes effect when you save.`)) return;
      remove(index);
    },
    [getValues, guide, remove],
  );

  const add = () => {
    const taken = getValues(`${guide}.sections`).map((s) => s.id);
    append(emptySection(uniqueId("new-section", taken)), { shouldFocus: false });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h3 className="font-heading text-2xl leading-tight">Sections</h3>
          <p className="text-sm text-muted-foreground">Drag the grip (or use the arrows) to reorder. Each section gets its own page.</p>
        </div>
        <Button type="button" variant="outline" onClick={add} disabled={count >= LIMITS.sections}>
          <Plus data-icon="inline-start" />
          Add section
        </Button>
      </div>

      <ListError name={`${guide}.sections`} />

      <DndContext id={`dnd-${guide}`} sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={fields} strategy={verticalListSortingStrategy}>
          <ol className="flex flex-col gap-2">
            {fields.map((field, index) => (
              <SortableSection
                key={field.id}
                sortableId={field.id}
                guide={guide}
                index={index}
                count={count}
                defaultOpen={mounted}
                onMove={onMove}
                onRemove={onRemove}
              />
            ))}
          </ol>
        </SortableContext>
      </DndContext>

      {count === 0 ? (
        <p className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">
          No sections yet. Add one to get started.
        </p>
      ) : null}
    </div>
  );
}

interface SortableSectionProps {
  sortableId: string;
  guide: GuideTab;
  index: number;
  count: number;
  defaultOpen: boolean;
  onMove: (index: number, delta: -1 | 1) => void;
  onRemove: (index: number) => void;
}

const SortableSection = memo(function SortableSection({
  sortableId,
  guide,
  index,
  count,
  defaultOpen,
  onMove,
  onRemove,
}: SortableSectionProps) {
  const { control, getValues, setValue } = useFormContext<AdminFormValues>();
  const base = `${guide}.sections.${index}` as const;
  const [title, slug, icon] = useWatch({ control, name: [`${base}.title`, `${base}.id`, `${base}.icon`] });
  const { errors } = useFormState({ control, name: base });
  const invalid = get(errors, base) !== undefined;

  const [expanded, setExpanded] = useState(defaultOpen);
  // A section with a problem stays open so the message is visible.
  const open = expanded || invalid;
  const panelId = useId();

  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: sortableId,
  });

  const generateId = () =>
    setValue(`${base}.id`, slugify(getValues(`${base}.title`)), { shouldDirty: true, shouldValidate: true });

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "rounded-2xl border bg-card shadow-xs",
        isDragging && "relative z-10 shadow-lg ring-2 ring-primary/30",
        invalid && "border-destructive/50",
      )}
    >
      <div className="flex items-center gap-1.5 p-2 pr-2.5">
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={`Reorder "${title || "Untitled"}"`}
          className="grid size-9 shrink-0 cursor-grab touch-none place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none active:cursor-grabbing"
        >
          <GripVertical className="size-4" />
        </button>
        <SectionIcon icon={icon} size="sm" />
        <button
          type="button"
          onClick={() => setExpanded(!open)}
          aria-expanded={open}
          aria-controls={panelId}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none"
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{title || "Untitled section"}</span>
            <span className="block truncate font-mono text-xs text-muted-foreground">/{slug || "…"}</span>
          </span>
          {invalid ? <Badge variant="destructive">Needs attention</Badge> : null}
          <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
        </button>
        <div className="flex shrink-0 items-center">
          <Button type="button" variant="ghost" size="icon-sm" disabled={index === 0} onClick={() => onMove(index, -1)} aria-label="Move up">
            <ArrowUp />
          </Button>
          <Button type="button" variant="ghost" size="icon-sm" disabled={index === count - 1} onClick={() => onMove(index, 1)} aria-label="Move down">
            <ArrowDown />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => onRemove(index)}
            aria-label={`Delete "${title || "Untitled"}"`}
            className="text-muted-foreground hover:text-destructive"
          >
            <Trash2 />
          </Button>
        </div>
      </div>

      {open ? (
        <div id={panelId} className="flex flex-col gap-5 border-t px-4 pt-4 pb-5 sm:px-5">
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <TextField name={`${base}.title`} label="Title" maxLength={LIMITS.title} />
            <div className="flex items-start gap-2">
              <TextField
                name={`${base}.id`}
                label="URL id"
                hint="Lowercase letters, numbers and dashes. Changing it changes the page link."
                maxLength={LIMITS.idLength}
                className="font-mono"
                itemClassName="flex-1"
                transform={(v) => v.toLowerCase()}
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="mt-5 size-9 shrink-0"
                onClick={generateId}
                aria-label="Generate id from title"
                title="Generate from title"
              >
                <WandSparkles />
              </Button>
            </div>
            <FormField
              control={control}
              name={`${base}.icon`}
              render={({ field }) => (
                <FormItem className="gap-1.5">
                  <FormLabel>Icon</FormLabel>
                  <Select
                    value={field.value ?? "none"}
                    onValueChange={(v) => field.onChange(v === "none" ? undefined : v)}
                    disabled={field.disabled}
                  >
                    <FormControl>
                      <SelectTrigger ref={field.ref} onBlur={field.onBlur} className="w-full">
                        <SelectValue placeholder="Choose an icon" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="none">Default icon</SelectItem>
                      {ICON_NAMES.map((name) => (
                        <SelectItem key={name} value={name}>
                          {iconElement(name)}
                          {ICON_LABELS[name]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage className="text-xs font-medium" />
                </FormItem>
              )}
            />
            <TextField name={`${base}.summary`} label="Summary" hint="One line shown in the section list." maxLength={LIMITS.summary} />
          </div>

          <FormField
            control={control}
            name={`${base}.body`}
            render={({ field, fieldState }) => (
              <FormItem className="gap-1.5">
                <FormLabel>Body</FormLabel>
                <Suspense fallback={<BodyEditorLoading />}>
                  <FormControl>
                    <BodyEditor
                      ref={field.ref}
                      value={field.value}
                      onChange={field.onChange}
                      onBlur={field.onBlur}
                      disabled={field.disabled}
                      aria-label="Body"
                    />
                  </FormControl>
                </Suspense>
                {fieldState.error ? (
                  <FormMessage className="text-xs font-medium" />
                ) : (
                  <FormDescription className="text-xs">
                    Markdown shortcuts work as you type: ## or ### for headings, - for a list, [ ] for a checklist.
                  </FormDescription>
                )}
              </FormItem>
            )}
          />

          <QuickFactsEditor base={base} />
          <PhotosEditor base={base} />
        </div>
      ) : null}
    </li>
  );
});

function QuickFactsEditor({ base }: { base: `${GuideTab}.sections.${number}` }) {
  const { control } = useFormContext<AdminFormValues>();
  const { fields, append, move, remove } = useFieldArray({ control, name: `${base}.quickFacts` });
  const sensors = useSortableSensors();
  const dndId = useId();

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = fields.findIndex((f) => f.id === active.id);
    const to = fields.findIndex((f) => f.id === over.id);
    if (from !== -1 && to !== -1) move(from, to);
  };

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 flex w-full items-center justify-between gap-2">
        <span>
          <span className="text-sm font-medium">Quick facts</span>
          <span className="block text-xs text-muted-foreground">
            Short label/value rows. Turn on “Call” for phone numbers. Drag the grip to reorder.
          </span>
        </span>
      </legend>
      <ListError name={`${base}.quickFacts`} />
      <DndContext id={dndId} sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={fields} strategy={verticalListSortingStrategy}>
          {fields.map((field, i) => (
            <SortableFact key={field.id} sortableId={field.id} name={`${base}.quickFacts.${i}`} index={i} onRemove={remove} />
          ))}
        </SortableContext>
      </DndContext>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="w-fit"
        disabled={fields.length >= LIMITS.factsPerSection}
        onClick={() => append(emptyFact())}
      >
        <Plus data-icon="inline-start" />
        Add quick fact
      </Button>
    </fieldset>
  );
}

function SortableFact({
  sortableId,
  name,
  index,
  onRemove,
}: {
  sortableId: string;
  name: `${GuideTab}.sections.${number}.quickFacts.${number}`;
  index: number;
  onRemove: (index: number) => void;
}) {
  const { control } = useFormContext<AdminFormValues>();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: sortableId,
  });

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "grid grid-cols-[auto_1fr] gap-2 rounded-xl bg-muted/50 p-3 sm:grid-cols-[auto_1fr_1fr_auto] sm:items-start",
        isDragging && "relative z-10 bg-muted shadow-md ring-2 ring-primary/30",
      )}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-label={`Reorder quick fact ${index + 1}`}
        className="row-span-2 grid h-9 w-7 cursor-grab touch-none place-items-center rounded-lg text-muted-foreground hover:bg-background hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none active:cursor-grabbing sm:row-span-1"
      >
        <GripVertical className="size-4" />
      </button>
      <TextField name={`${name}.label`} label="Label" hideLabel placeholder="Label" maxLength={LIMITS.factLabel} className="bg-background" itemClassName="gap-1" />
      <TextField name={`${name}.value`} label="Value" hideLabel placeholder="Value" maxLength={LIMITS.factValue} className="bg-background" itemClassName="col-start-2 gap-1 sm:col-start-auto" />
      <div className="col-start-2 flex items-center gap-3 sm:col-start-auto sm:h-9">
        <FormField
          control={control}
          name={`${name}.tel`}
          render={({ field }) => (
            <FormItem className="flex items-center gap-1.5">
              <FormControl>
                <Switch ref={field.ref} checked={field.value ?? false} onCheckedChange={field.onChange} onBlur={field.onBlur} />
              </FormControl>
              <FormLabel className="text-xs">Call</FormLabel>
            </FormItem>
          )}
        />
        <FormField
          control={control}
          name={`${name}.copyable`}
          render={({ field }) => (
            <FormItem className="flex items-center gap-1.5">
              <FormControl>
                <Switch ref={field.ref} checked={field.value ?? false} onCheckedChange={field.onChange} onBlur={field.onBlur} />
              </FormControl>
              <FormLabel className="text-xs">Copy</FormLabel>
            </FormItem>
          )}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={() => onRemove(index)}
          aria-label={`Remove quick fact ${index + 1}`}
          className="ml-auto text-muted-foreground hover:text-destructive"
        >
          <X />
        </Button>
      </div>
    </div>
  );
}
