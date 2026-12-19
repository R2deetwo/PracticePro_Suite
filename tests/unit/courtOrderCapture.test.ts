/**
 * VEGA CHUNK 2 (the §7 scoped plan, 2026-12-20) — the camera capture strip
 * feeding the SAME court-order extraction pipeline as uploads. The battery
 * pins:
 *   1. THE STRIP — scaled frame capture (never upscaled, honest when the
 *      stream is not ready), the byte budget against the pipeline's 8 MB
 *      cap, and the reorder/remove helpers that keep the strip in document
 *      order (the verbatim contract depends on page order);
 *   2. THE COMPOSITION — pages compose into ONE multi-page PDF (page k =
 *      capture k, strip order), each page sized from its own aspect, named
 *      honestly, typed application/pdf — the exact File the Chunk 1
 *      pipeline already accepts; no second AI path exists;
 *   3. THE DEGRADATION CONTRACT — camera support detection (secure context
 *      + getUserMedia), the getUserMedia error mapping (denied / no-camera
 *      / camera-busy / honest default) and copy that always offers the
 *      file-picker fallback; the capture never blocks the record form;
 *   4. THE DISCIPLINE — the capture module writes nothing (no convex
 *      import, no table mention), shares the pipeline's byte cap (imported,
 *      not duplicated), and the card hands the composed PDF through the
 *      SAME consent-gated extraction.run path as any upload.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve as resolvePath, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import {
  MAX_CAPTURE_PAGES,
  CAPTURE_MAX_EDGE_PX,
  computeScaledDimensions,
  dataUrlBytes,
  captureStripBytes,
  captureBudgetState,
  moveCapturePage,
  removeCapturePage,
  captureFileName,
  cameraSupportLevel,
  classifyCameraError,
  cameraFailureMessage,
  captureVideoFrame,
  composeCapturePdf,
  type CaptureCanvas,
  type CapturePage,
  type PdfFactoryDoc,
} from "../../src/utils/courtOrderCapture";
import { MAX_EXTRACTION_FILE_BYTES } from "../../src/utils/courtOrderExtractionClient";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolvePath(here, "../..");
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), "utf8");

const captureSource = read("src/utils/courtOrderCapture.ts");
const stripSource = read("src/components/details/CameraCaptureStrip.tsx");
const cardSource = read("src/components/details/CourtOrdersCard.tsx");

const pageOf = (bytes: number, i: number): CapturePage => ({
  id: `p-${i}`,
  dataUrl: `data:image/jpeg;base64,${"A".repeat(Math.ceil((bytes * 4) / 3))}`,
  width: 800,
  height: 1000,
  bytes,
  capturedAt: i,
});

// ─── 1. The strip ───────────────────────────────────────────────────────────

describe("capture frame geometry", () => {
  it("scales a landscape frame down to the max edge, preserving aspect", () => {
    expect(computeScaledDimensions(4000, 3000, CAPTURE_MAX_EDGE_PX)).toEqual({ width: 1600, height: 1200 });
  });

  it("scales a portrait frame the same way", () => {
    expect(computeScaledDimensions(3024, 4032, 1600)).toEqual({ width: 1200, height: 1600 });
  });

  it("never upscales a small frame", () => {
    expect(computeScaledDimensions(800, 600, 1600)).toEqual({ width: 800, height: 600 });
    expect(computeScaledDimensions(1600, 1600, 1600)).toEqual({ width: 1600, height: 1600 });
  });

  it("guards zero/absent dimensions", () => {
    expect(computeScaledDimensions(0, 0, 1600)).toEqual({ width: 0, height: 0 });
  });
});

describe("the strip byte budget (the pipeline's own cap, imported not duplicated)", () => {
  it("computes exact data-URL byte sizes", () => {
    expect(dataUrlBytes(`data:image/jpeg;base64,${btoa("hello")}`)).toBe(5);
    expect(dataUrlBytes("data:image/jpeg;base64,")).toBe(0);
    expect(dataUrlBytes("not-a-data-url")).toBe(0);
  });

  it("sums the strip", () => {
    expect(captureStripBytes([pageOf(1000, 0), pageOf(2000, 1)])).toBe(3000);
    expect(captureStripBytes([])).toBe(0);
  });

  it("composes honestly while the strip is inside the 8 MB cap", () => {
    const budget = captureBudgetState([pageOf(1_000_000, 0), pageOf(1_000_000, 1)]);
    expect(budget.pageCount).toBe(2);
    expect(budget.overByteBudget).toBe(false);
    expect(budget.canCompose).toBe(true);
    expect(budget.reason).toBeNull();
  });

  it("refuses compose BEFORE the pipeline has to refuse it again when over the cap", () => {
    const pages = Array.from({ length: 4 }, (_, i) => pageOf(2_500_000, i));
    const budget = captureBudgetState(pages);
    expect(budget.overByteBudget).toBe(true);
    expect(budget.canCompose).toBe(false);
    expect(budget.reason).toContain("8 MB");
  });

  it("pins the shared cap — the capture module imports the pipeline's limit", () => {
    expect(captureSource).toContain('import { MAX_EXTRACTION_FILE_BYTES } from "./courtOrderExtractionClient"');
  });

  it("refuses compose over the page cap, with the honest reason", () => {
    const pages = Array.from({ length: MAX_CAPTURE_PAGES + 1 }, (_, i) => pageOf(10_000, i));
    const budget = captureBudgetState(pages);
    expect(budget.overPageCap).toBe(true);
    expect(budget.canCompose).toBe(false);
    expect(budget.reason).toContain(String(MAX_CAPTURE_PAGES));
  });

  it("refuses compose on an empty strip", () => {
    expect(captureBudgetState([]).canCompose).toBe(false);
  });
});

describe("strip ordering (document order is the verbatim contract)", () => {
  const pages = ["a", "b", "c", "d"];

  it("moves a page earlier and later", () => {
    expect(moveCapturePage(pages, 1, 0)).toEqual(["b", "a", "c", "d"]);
    expect(moveCapturePage(pages, 1, 3)).toEqual(["a", "c", "d", "b"]);
  });

  it("is a no-op out of range or when nothing changes", () => {
    expect(moveCapturePage(pages, 0, 0)).toBe(pages);
    expect(moveCapturePage(pages, -1, 2)).toBe(pages);
    expect(moveCapturePage(pages, 1, 99)).toBe(pages);
  });

  it("never mutates the strip in place", () => {
    const copy = [...pages];
    moveCapturePage(pages, 0, 3);
    expect(pages).toEqual(copy);
  });

  it("removes a page and preserves the rest in order", () => {
    expect(removeCapturePage(pages, 1)).toEqual(["a", "c", "d"]);
    expect(removeCapturePage(pages, 0)).toEqual(["b", "c", "d"]);
    expect(removeCapturePage(pages, 3)).toEqual(["a", "b", "c"]);
    expect(removeCapturePage(pages, -5)).toBe(pages);
    expect(removeCapturePage([], 0)).toEqual([]);
  });
});

describe("the composed file name", () => {
  it("is stable, sortable and honest about its origin", () => {
    expect(captureFileName(new Date(2026, 11, 20, 14, 3, 5))).toBe("court-order-capture-20261220-140305.pdf");
  });
});

// ─── 2. Frame capture (injectable canvas — node battery) ────────────────────

function fakeCanvas(record: string[][], dataUrl: string) {
  const canvas: CaptureCanvas = {
    width: 0,
    height: 0,
    getContext() {
      return {
        drawImage(_image: unknown, dx: number, dy: number, dw: number, dh: number) {
          record.push([String(dx), String(dy), String(dw), String(dh)]);
        },
      };
    },
    toDataURL() {
      return dataUrl;
    },
  };
  return canvas;
}

describe("captureVideoFrame (the §7 captureFrame pipeline)", () => {
  const jpeg = `data:image/jpeg;base64,${btoa("frame-bytes")}`;

  it("draws the video frame scaled to the max edge and returns the page", async () => {
    const drawn: string[][] = [];
    const page = await captureVideoFrame(
      { videoWidth: 4032, videoHeight: 3024 },
      {
        createCanvas: (w, h) => {
          const c = fakeCanvas(drawn, jpeg);
          c.width = w;
          c.height = h;
          return c;
        },
      }
    );
    expect(page.width).toBe(1600);
    expect(page.height).toBe(1200);
    expect(drawn).toEqual([["0", "0", "1600", "1200"]]);
    expect(page.dataUrl).toBe(jpeg);
    expect(page.bytes).toBe(dataUrlBytes(jpeg));
    expect(page.id).toBeTruthy();
    expect(page.capturedAt).toBeGreaterThan(0);
  });

  it("throws honestly when the stream has not produced a frame yet", async () => {
    await expect(
      captureVideoFrame({ videoWidth: 0, videoHeight: 0 }, { createCanvas: () => fakeCanvas([], "") })
    ).rejects.toThrow(/not ready/i);
  });

  it("throws honestly when the frame comes back empty", async () => {
    await expect(
      captureVideoFrame({ videoWidth: 100, videoHeight: 100 }, { createCanvas: () => fakeCanvas([], "") })
    ).rejects.toThrow(/empty/i);
  });

  it("gives each page a distinct id", async () => {
    let n = 0;
    const page = await captureVideoFrame(
      { videoWidth: 100, videoHeight: 100 },
      { createCanvas: (w, h) => { const c = fakeCanvas([], jpeg); c.width = w; c.height = h; return c; }, newId: () => `id-${++n}` }
    );
    expect(page.id).toBe("id-1");
    const page2 = await captureVideoFrame(
      { videoWidth: 100, videoHeight: 100 },
      { createCanvas: (w, h) => { const c = fakeCanvas([], jpeg); c.width = w; c.height = h; return c; }, newId: () => `id-${++n}` }
    );
    expect(page2.id).toBe("id-2");
  });
});

// ─── 3. The composition — one PDF, strip order, pipeline-ready ──────────────

function fakePdfDoc() {
  const calls: string[] = [];
  const formats: Array<[number, number]> = [];
  const images: string[] = [];
  const doc: PdfFactoryDoc = {
    addPage(format) {
      calls.push(`addPage`);
      formats.push([format[0], format[1]]);
    },
    addImage(dataUrl, format, x, y, w, h) {
      calls.push(`addImage:${format}`);
      images.push(`${dataUrl}@${x},${y},${w},${h}`);
    },
    output() {
      calls.push("output");
      return new Uint8Array([37, 80, 68, 70]);
    },
  };
  return { doc, calls, formats, images };
}

describe("composeCapturePdf (the bridge into the Chunk 1 pipeline)", () => {
  const pages = [
    { dataUrl: "data:image/jpeg;base64,AAAA", width: 800, height: 1000 },
    { dataUrl: "data:image/jpeg;base64,BBBB", width: 1000, height: 800 },
    { dataUrl: "data:image/jpeg;base64,CCCC", width: 800, height: 1000 },
  ];

  it("composes ONE multi-page PDF in strip order (page k = capture k)", async () => {
    const { doc, calls, formats, images } = fakePdfDoc();
    const file = await composeCapturePdf(pages, { createPdf: async () => doc, fileName: "court-order-capture-test.pdf" });
    expect(calls.filter((c) => c === "addPage")).toHaveLength(2); // pages 2 & 3
    expect(calls.filter((c) => c.startsWith("addImage"))).toHaveLength(3);
    expect(images[0]).toContain("AAAA");
    expect(images[1]).toContain("BBBB");
    expect(images[2]).toContain("CCCC");
    expect(file.name).toBe("court-order-capture-test.pdf");
    expect(file.type).toBe("application/pdf");
    expect(file.size).toBe(4);
  });

  it("sizes each PDF page from its own aspect (px → pt at 0.75)", async () => {
    const formats: Array<[number, number]> = [];
    await composeCapturePdf(pages, {
      createPdf: async (first) => {
        formats.push([first[0], first[1]]);
        return {
          addPage: (f) => { formats.push([f[0], f[1]]); },
          addImage: () => {},
          output: () => new Uint8Array([1]),
        };
      },
    });
    expect(formats).toEqual([
      [800 * 0.75, 1000 * 0.75],
      [1000 * 0.75, 800 * 0.75],
      [800 * 0.75, 1000 * 0.75],
    ]);
  });

  it("refuses an empty strip honestly", async () => {
    await expect(composeCapturePdf([], { createPdf: async () => fakePdfDoc().doc })).rejects.toThrow(/at least one page/i);
  });

  it("defaults the file name to the honest capture pattern", async () => {
    const file = await composeCapturePdf([{ dataUrl: "data:image/jpeg;base64,AA", width: 100, height: 100 }], {
      createPdf: async () => fakePdfDoc().doc,
      fileName: undefined,
    });
    expect(file.name).toMatch(/^court-order-capture-\d{8}-\d{6}\.pdf$/);
    expect(file.type).toBe("application/pdf");
  });
});

// ─── 4. The degradation contract (§7) ───────────────────────────────────────

describe("camera support + failure classification", () => {
  it("is available only in a secure context with getUserMedia", () => {
    expect(cameraSupportLevel({ mediaDevices: { getUserMedia: () => {} }, isSecureContext: true })).toBe("available");
    expect(cameraSupportLevel({ mediaDevices: { getUserMedia: () => {} }, isSecureContext: false })).toBe("unavailable");
    expect(cameraSupportLevel({ mediaDevices: null, isSecureContext: true })).toBe("unavailable");
    expect(cameraSupportLevel({ mediaDevices: {}, isSecureContext: true })).toBe("unavailable");
    expect(cameraSupportLevel({ isSecureContext: true })).toBe("unavailable");
  });

  it("maps the getUserMedia failure names to honest kinds", () => {
    expect(classifyCameraError({ name: "NotAllowedError" })).toBe("denied");
    expect(classifyCameraError({ name: "PermissionDeniedError" })).toBe("denied");
    expect(classifyCameraError({ name: "NotFoundError" })).toBe("no-camera");
    expect(classifyCameraError({ name: "OverconstrainedError" })).toBe("no-camera");
    expect(classifyCameraError({ name: "NotReadableError" })).toBe("camera-busy");
    expect(classifyCameraError({ name: "TrackStartError" })).toBe("camera-busy");
    expect(classifyCameraError({ name: "AbortError" })).toBe("camera-error");
    expect(classifyCameraError(null)).toBe("camera-error");
  });

  it("always offers the file-picker fallback in the failure copy", () => {
    for (const kind of ["denied", "no-camera", "camera-busy", "camera-error"] as const) {
      expect(cameraFailureMessage(kind)).toContain("file picker");
    }
    expect(cameraFailureMessage("denied")).toContain("browser settings");
    expect(cameraFailureMessage("no-camera")).toContain("same extraction");
  });
});

// ─── 5. The discipline — same pipeline, nothing written ─────────────────────

describe("the capture feeds the SAME extraction pipeline (§7)", () => {
  it("the strip composes a PDF and hands it to the card — no second AI path", () => {
    expect(stripSource).toContain("composeCapturePdf");
    expect(stripSource).toContain("getUserMedia");
    // No extraction call of its own — the strip never talks to the action.
    expect(stripSource).not.toContain("courtOrderExtraction");
    expect(stripSource).not.toContain("useAction");
  });

  it("the card runs the composed PDF through the consent-gated extraction.run path", () => {
    expect(cardSource).toContain('import { CameraCaptureStrip } from "./CameraCaptureStrip"');
    expect(cardSource).toContain("runExtractionWithConsent(file)");
    expect(cardSource).toContain("extraction.run(target)");
  });

  it("the capture module writes nothing — no convex import, no table, no mutation", () => {
    expect(captureSource).not.toMatch(/from ["'].*convex\//);
    expect(captureSource).not.toMatch(/\bctx\.db\b/);
    expect(captureSource).not.toMatch(/useMutation|internalMutation|\.mutation\(/);
    expect(captureSource).not.toContain("courtOrders");
  });

  it("tesseract stays out of the path (owner decision, carried from Chunk 1)", () => {
    // The prose may mention the owner decision; the CODE must not use it.
    expect(captureSource).not.toMatch(/tesseract\.js|from ["']tesseract|createWorker|recognize\(/);
    expect(stripSource).not.toMatch(/tesseract\.js|from ["']tesseract|createWorker|recognize\(/);
  });
});
