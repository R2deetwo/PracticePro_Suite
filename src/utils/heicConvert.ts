/**
 * heicConvert — ROUND 55 (owner spec Chunk 5.1): iPhone HEIC/HEIF captures
 * become JPEG before upload so files open reliably in every browser and
 * portal (the viewer's <img> cannot decode HEIC; previews were broken).
 *
 * The conversion is BROWSER-SIDE (heic2any wraps libheif-wasm): no server
 * dependency, no quality loss beyond one 0.92 JPEG encode, and the
 * original name carries over with the .jpg extension. Every image-accepting
 * upload path (DocumentForm, CourtCaptureBar, OriginatingProcessUpload)
 * funnels through ensureBrowserSafeImage().
 *
 * Failure contract: a HEIC that fails to decode resolves with converted
 * false — the caller passes the ORIGINAL file through (storage and the
 * ALDIA Gemini analysis both still accept HEIC; only the inline preview is
 * degraded), never a dead upload.
 */
/** Detect the HEIC family by extension or MIME. */
export function isHeicFile(file: File): boolean {
  const name = (file?.name || "").toLowerCase();
  const type = (file?.type || "").toLowerCase();
  return (
    name.endsWith(".heic") ||
    name.endsWith(".heif") ||
    type === "image/heic" ||
    type === "image/heif" ||
    type === "image/heic-sequence" ||
    type === "image/heif-sequence"
  );
}

/** Convert one HEIC/HEIF file to JPEG (0.92 quality), keeping the base name.
 *  heic2any (libheif-wasm, ~1 MB) is DYNAMICALLY imported so the main
 *  bundle never carries it — only an actual HEIC upload pays the cost. */
export async function convertHeicToJpeg(file: File): Promise<File> {
  const mod = (await import("heic2any")) as unknown as { default: any };
  const heic2any = mod.default ?? mod;
  const out = await heic2any({ blob: file, toType: "image/jpeg", quality: 0.92 });
  const blob = Array.isArray(out) ? out[0] : out;
  if (!blob) throw new Error("HEIC decode produced no output");
  const base = (file.name || "photo").replace(/\.(heic|heif)$/i, "").replace(/\.[^.]+$/, "");
  const jpeg = new File([blob], `${base || "photo"}.jpg`, {
    type: "image/jpeg",
    lastModified: file.lastModified || Date.now(),
  });
  return jpeg;
}

/**
 * Pass-through for ordinary files; HEIC/HEIF becomes a JPEG.
 * On a decode failure the ORIGINAL file is returned with `converted:false`
 * so the upload never blocks (analysis still accepts HEIC server-side).
 */
export async function ensureBrowserSafeImage(
  file: File,
): Promise<{ file: File; converted: boolean; error?: string }> {
  if (!isHeicFile(file)) return { file, converted: false };
  try {
    const jpeg = await convertHeicToJpeg(file);
    return { file: jpeg, converted: true };
  } catch (e: any) {
    return { file, converted: false, error: e?.message || "HEIC decode failed" };
  }
}
