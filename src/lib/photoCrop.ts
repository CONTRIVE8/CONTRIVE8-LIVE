/**
 * Profile photo checks and cropping (browser side).
 *
 *  - sniffImageType looks at the first bytes of the file, so a renamed .exe or a text file called photo.png is refused
 *  - inspectImage really decodes the file (a corrupt image fails here) and enforces the pixel limits
 *  - cropToBlob draws the part of the picture the person framed into a square (or banner) and encodes it,
 *                       so zoom and position change the SAVED image - they are not a CSS effect
 */
import { PROFILE_IMAGE_MAX_MB, ProfileImageKind, validateProfileImage } from "@/lib/profileImage";

export const PHOTO_MIN_SIDE = 200;       // px - smaller than this looks blurry as an avatar
export const PHOTO_MAX_SIDE = 8000;      // px per side
export const PHOTO_MAX_PIXELS = 40_000_000;
export const AVATAR_OUTPUT = 512;        // saved avatar is 512 x 512
export const COVER_OUTPUT = { width: 1500, height: 500 } as const;

export type SniffedType = "image/jpeg" | "image/png" | "image/webp" | "image/gif" | null;

export function sniffImageType(b: Uint8Array): SniffedType {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "image/gif";
  return null;
}

export interface Dimensions { width: number; height: number }

/** Pure rules for a decoded picture's size. */
export function checkDimensions({ width, height }: Dimensions): string | null {
  if (!width || !height) return "That image couldn't be read. It may be damaged.";
  if (Math.min(width, height) < PHOTO_MIN_SIDE) return `That image is too small (${width}×${height}). Use one at least ${PHOTO_MIN_SIDE}×${PHOTO_MIN_SIDE} pixels.`;
  if (Math.max(width, height) > PHOTO_MAX_SIDE || width * height > PHOTO_MAX_PIXELS) return `That image is too large (${width}×${height}). Use one under ${PHOTO_MAX_SIDE} pixels on each side.`;
  return null;
}

export const decodeImage = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => (img.naturalWidth > 0 ? resolve(img) : reject(new Error("empty")));
    img.onerror = () => reject(new Error("decode"));
    img.src = src;
  });

const readHead = (file: Blob): Promise<Uint8Array> => {
  const head = file.slice(0, 16);
  if (typeof head.arrayBuffer === "function") return head.arrayBuffer().then((b) => new Uint8Array(b));
  return new Promise((resolve, reject) => { // older browsers
    const r = new FileReader();
    r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
    r.onerror = () => reject(r.error);
    r.readAsArrayBuffer(head);
  });
};

/** Everything we can check before opening the editor. Resolves to an error message, or null when the file is a good picture. */
export async function inspectImage(file: File, kind: ProfileImageKind): Promise<{ error: string | null; width?: number; height?: number }> {
  const basic = validateProfileImage(file, kind);
  if (basic) return { error: basic };
  let real: SniffedType;
  try { real = sniffImageType(await readHead(file)); } catch { return { error: "That file couldn't be read." }; }
  if (!real) return { error: "That file isn't a real JPG, PNG or WebP image." };
  const url = URL.createObjectURL(file);
  try {
    const img = await decodeImage(url);
    const err = checkDimensions({ width: img.naturalWidth, height: img.naturalHeight });
    return err ? { error: err } : { error: null, width: img.naturalWidth, height: img.naturalHeight };
  } catch {
    return { error: "That image couldn't be read. It may be damaged - please choose another." };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export interface CropArea { x: number; y: number; width: number; height: number }

/** Output size for a crop: avatars are squares; covers keep the 3:1 banner shape. Never larger than the framed area (no fake upscaling beyond 1x of the source). */
export function outputSize(kind: ProfileImageKind, area: CropArea): Dimensions {
  const target = kind === "cover" ? COVER_OUTPUT : { width: AVATAR_OUTPUT, height: AVATAR_OUTPUT };
  const scale = Math.min(1, area.width / target.width);
  return { width: Math.max(1, Math.round(target.width * Math.max(scale, 0.25))), height: Math.max(1, Math.round(target.height * Math.max(scale, 0.25))) };
}

/** Pick the quality that keeps the file inside the size limit. */
export const QUALITY_STEPS = [0.9, 0.8, 0.7, 0.6, 0.5];

const toBlob = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), type, quality));

/**
 * Cut `area` (in source-image pixels, as reported by the cropper) out of `src` and encode it.
 * Transparent areas are filled with a dark background so PNGs with transparency don't turn black in JPEG.
 */
export async function cropToBlob(src: string, area: CropArea, kind: ProfileImageKind): Promise<Blob> {
  const img = await decodeImage(src);
  const { width, height } = outputSize(kind, area);
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Your browser can't process images. Try a different browser.");
  ctx.fillStyle = "#0b0b12"; ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, area.x, area.y, area.width, area.height, 0, 0, width, height);
  const max = PROFILE_IMAGE_MAX_MB[kind] * 1024 * 1024;
  let last: Blob | null = null;
  for (const q of QUALITY_STEPS) {
    const b = await toBlob(canvas, "image/jpeg", q);
    if (!b) break;
    last = b;
    if (b.size <= Math.min(max, 1_500_000)) return b;
  }
  if (last && last.size <= max) return last;
  throw new Error("Couldn't prepare that photo. Try a different image.");
}

export const croppedFile = (blob: Blob, kind: ProfileImageKind): File =>
  new File([blob], `${kind}.jpg`, { type: "image/jpeg", lastModified: Date.now() });
