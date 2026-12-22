import type { SectionImage } from "~/content/schema";
import { cn } from "~/lib/utils";

/**
 * A section's photos as numbered sign plates ("Fig. 01"). Each opens the full
 * photo. `mediaBase` is the guide's photo route (/media or /caregiver/media),
 * which enforces that guide's access rule.
 */
export function SectionPhotos({ images, mediaBase }: { images: SectionImage[]; mediaBase: string }) {
  if (images.length === 0) return null;
  const single = images.length === 1;
  return (
    <section aria-label="Photos" className="mb-10">
      <p className="sign-label mb-3 border-b-[3px] border-foreground pb-2.5">Look for</p>
      <ol className={cn("grid gap-4", single ? "max-w-md" : "sm:grid-cols-2")}>
        {images.map((image, index) => (
          <li key={image.id}>
            <PhotoPlate image={image} src={`${mediaBase}/${image.id}`} index={index} />
          </li>
        ))}
      </ol>
    </section>
  );
}

export function PhotoPlate({ image, src, index }: { image: SectionImage; src: string; index: number }) {
  return (
    <figure className="overflow-hidden rounded-md border bg-card">
      <a href={src} target="_blank" rel="noopener noreferrer" className="block bg-plate outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50">
        <img
          src={src}
          alt={image.alt}
          width={image.width}
          height={image.height}
          loading="lazy"
          decoding="async"
          className="aspect-[4/3] w-full object-cover"
        />
      </a>
      <figcaption className="flex items-baseline gap-3 px-3.5 py-2.5 text-sm">
        <span className="font-mono text-xs font-semibold text-primary">Fig. {String(index + 1).padStart(2, "0")}</span>
        <span className="min-w-0 flex-1">{image.caption || image.alt}</span>
      </figcaption>
    </figure>
  );
}
