/**
 * A section's photos in the /admin editor: a react-dropzone-esm drop area plus
 * one card per photo (preview, required description, optional caption).
 *
 * Dropped files are prepared in the browser (resized, re-encoded to JPEG, so
 * EXIF/GPS never leave the device; app/lib/photo.ts) and kept in the
 * editor's pending-photo store under a temporary `new_` id until the save
 * posts them along with the guides (see admin-editor.tsx). Saved photos
 * preview from /admin/media/:id.
 */
import { createContext, useContext, useState } from "react";
import { useDropzone } from "react-dropzone-esm";
import { ArrowLeft, ArrowRight, ImagePlus, LoaderCircle, Trash2 } from "lucide-react";
import { useFieldArray, useFormContext } from "react-hook-form";

import { LIMITS, PENDING_IMAGE_ID_PATTERN } from "~/content/schema";
import { pendingImageId, preparePhoto } from "~/lib/photo";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import type { AdminFormValues, FormImage, GuideTab } from "./draft";
import { TextField } from "./field";

export interface PendingPhoto {
  file: File;
  url: string;
}

/** Photos added in this editor session and not saved yet, by temporary id. */
export type PendingPhotos = Map<string, PendingPhoto>;

const PendingPhotosContext = createContext<PendingPhotos | null>(null);
export const PendingPhotosProvider = PendingPhotosContext.Provider;

function usePendingPhotos(): PendingPhotos {
  const store = useContext(PendingPhotosContext);
  if (!store) throw new Error("PhotosEditor needs a PendingPhotosProvider");
  return store;
}

/** The files to upload with a save: pending photos the saved values still use. */
export function pendingFilesFor(store: PendingPhotos, values: { guest: { sections: { images?: FormImage[] }[] }; caregiver: { sections: { images?: FormImage[] }[] } }): File[] {
  const files: File[] = [];
  for (const guide of [values.guest, values.caregiver]) {
    for (const section of guide.sections) {
      for (const image of section.images ?? []) {
        const pending = PENDING_IMAGE_ID_PATTERN.test(image.id) ? store.get(image.id) : undefined;
        if (pending) files.push(pending.file);
      }
    }
  }
  return files;
}

export function PhotosEditor({ base }: { base: `${GuideTab}.sections.${number}` }) {
  const { control } = useFormContext<AdminFormValues>();
  const { fields, append, move, remove } = useFieldArray({ control, name: `${base}.images`, keyName: "key" });
  const pending = usePendingPhotos();
  const [preparing, setPreparing] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const room = LIMITS.imagesPerSection - fields.length - preparing;

  const onDrop = async (accepted: File[], rejected: unknown[]) => {
    const files = accepted.slice(0, Math.max(0, room));
    setProblem(
      rejected.length > 0
        ? "Some files weren't images and were skipped."
        : accepted.length > files.length
          ? `A section holds up to ${LIMITS.imagesPerSection} photos.`
          : null,
    );
    if (files.length === 0) return;
    setPreparing((n) => n + files.length);
    const results = await Promise.allSettled(
      files.map(async (file) => {
        const id = pendingImageId();
        const photo = await preparePhoto(file, id);
        return { id, photo };
      }),
    );
    setPreparing((n) => n - files.length);
    const ready: FormImage[] = [];
    for (const result of results) {
      if (result.status === "rejected") {
        setProblem("A photo couldn't be read. Try a JPEG, PNG or WebP.");
        continue;
      }
      const { id, photo } = result.value;
      pending.set(id, { file: photo.file, url: URL.createObjectURL(photo.file) });
      ready.push({ id, alt: "", caption: "", width: photo.width, height: photo.height });
    }
    if (ready.length > 0) append(ready, { shouldFocus: false });
  };

  const { getRootProps, getInputProps, isDragActive, open } = useDropzone({
    onDrop: (accepted, rejected) => void onDrop(accepted, rejected),
    accept: { "image/*": [] },
    multiple: true,
    noClick: true,
    noKeyboard: true,
    disabled: room <= 0,
  });

  const onRemove = (index: number) => {
    const id = fields[index]?.id;
    const photo = id ? pending.get(id) : undefined;
    if (photo && id) {
      URL.revokeObjectURL(photo.url);
      pending.delete(id);
    }
    remove(index);
  };

  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-2">
        <span className="text-sm font-medium">Photos</span>
        <span className="block text-xs text-muted-foreground">
          Show guests what to look for. Photos are resized and their location data removed before upload.
        </span>
      </legend>

      {fields.length > 0 ? (
        <ol className="grid gap-3 sm:grid-cols-2">
          {fields.map((field, index) => (
            <li key={field.key} className="flex flex-col gap-3 rounded-xl bg-muted/50 p-3">
              <div className="relative overflow-hidden rounded-md bg-plate">
                <img
                  src={pending.get(field.id)?.url ?? `/admin/media/${field.id}`}
                  alt=""
                  width={field.width}
                  height={field.height}
                  className="aspect-[4/3] w-full object-cover"
                />
                {PENDING_IMAGE_ID_PATTERN.test(field.id) ? (
                  <span className="sign-tag absolute top-2 left-2 bg-primary text-[0.6rem] text-primary-foreground">New</span>
                ) : null}
              </div>
              <TextField
                name={`${base}.images.${index}.alt`}
                label="What's in the photo?"
                hint="Read aloud by screen readers, and how the house assistant finds it."
                maxLength={LIMITS.imageAlt}
                className="bg-background"
              />
              <TextField
                name={`${base}.images.${index}.caption`}
                label="Caption (optional)"
                maxLength={LIMITS.imageCaption}
                className="bg-background"
              />
              <div className="flex items-center gap-1">
                <Button type="button" variant="ghost" size="icon-sm" disabled={index === 0} onClick={() => move(index, index - 1)} aria-label="Move photo earlier">
                  <ArrowLeft />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={index === fields.length - 1}
                  onClick={() => move(index, index + 1)}
                  aria-label="Move photo later"
                >
                  <ArrowRight />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => onRemove(index)}
                  className="ml-auto text-muted-foreground hover:text-destructive"
                >
                  <Trash2 data-icon="inline-start" />
                  Remove
                </Button>
              </div>
            </li>
          ))}
        </ol>
      ) : null}

      <div
        {...getRootProps({
          className: cn(
            "flex flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors",
            isDragActive ? "border-primary bg-primary/5" : "border-border",
            room <= 0 && "opacity-60",
          ),
        })}
      >
        <input {...getInputProps()} />
        <span className="grid size-10 place-items-center rounded-sm bg-plate text-plate-foreground" aria-hidden="true">
          {preparing > 0 ? <LoaderCircle className="size-5 animate-spin" /> : <ImagePlus className="size-5" />}
        </span>
        <p className="text-sm">
          {preparing > 0
            ? `Preparing ${preparing} photo${preparing === 1 ? "" : "s"}…`
            : room <= 0
              ? `This section has the most photos it can hold (${LIMITS.imagesPerSection}).`
              : isDragActive
                ? "Drop to add"
                : "Drag photos here, or"}
        </p>
        {room > 0 && preparing === 0 && !isDragActive ? (
          <Button type="button" variant="outline" size="sm" onClick={open}>
            Choose photos
          </Button>
        ) : null}
      </div>
      {problem ? <output className="block text-sm font-medium text-destructive">{problem}</output> : null}
    </fieldset>
  );
}
