/**
 * Browser-side photo prep for the /admin editor: every photo is decoded,
 * turned upright, scaled to at most MAX_EDGE px and re-encoded as JPEG before
 * upload. Re-encoding through a canvas keeps only the pixels, so EXIF data
 * (GPS position, camera serials, timestamps) never leaves the device. The
 * server checks and strips again (app/lib/media.server.ts).
 */
const MAX_EDGE = 2000;
const QUALITY = 0.85;

export interface PreparedPhoto {
  file: File;
  width: number;
  height: number;
}

export async function preparePhoto(source: File, id: string): Promise<PreparedPhoto> {
  const bitmap = await createImageBitmap(source, { imageOrientation: "from-image" });
  try {
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is not available");
    // JPEG has no transparency: put PNG cut-outs on white instead of black.
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", QUALITY));
    if (!blob) throw new Error("Could not encode the photo");
    return { file: new File([blob], `${id}.jpg`, { type: "image/jpeg" }), width, height };
  } finally {
    bitmap.close();
  }
}

export function pendingImageId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `new_${Array.from(bytes, (b) => (b % 36).toString(36)).join("")}`;
}
