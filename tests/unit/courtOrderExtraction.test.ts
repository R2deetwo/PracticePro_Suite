/**
 * VEGA CHUNK 1 (the §7 scoped plan, 2026-12-20) — court-order extraction &
 * review. The battery pins:
 *   1. THE VERBATIM CONTRACT — the instruction forbids re-wording/inventing
 *      ("never a certified copy"), the response schema constrains the model,
 *      the record cap cuts only with an explicit marker;
 *   2. THE ROUTES — pdf/docx/txt take the text layer first (§7 "PDF text
 *      layer first"), scans/images ride Gemini file-mode vision through
 *      Convex storage, a scan downgrades honestly from text→file, tesseract
 *      is nowhere in the path;
 *   3. THE KEYS (S2) — the key rides the x-goog-api-key HEADER, never a URL;
 *      firm key (skipped when the firm is fully configured for its own
 *      openai-compatible endpoint) → platform env key;
 *   4. THE PRIVACY FALLBACK — provider=endpoint routes EVERY call to the
 *      dedicated/zero-retention endpoint (documented contract), never to
 *      Gemini, and the result discloses which route served it;
 *   5. HONEST FAILURES — safety-blocked, empty, malformed and oversized
 *      extractions are errors, never fake successes;
 *   6. THE GUARD STAYS TRUTHFUL — the extraction module writes nothing and
 *      mentions no court-order tables; the reviewed draft reaches the
 *      record ONLY as a form prefill through the sanctioned record path;
 *      the UI carries the consent gate, the Accept/Edit review panel and
 *      the standing non-certified notice.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { resolve as resolvePath, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "fs";

import {
  VERBATIM_EXTRACTION_RULES,
  extractionResponseSchema,
  resolveExtractionApiKey,
  mapExtractionProviderError,
  enforceRecordCap,
  normalizeExtraction,
  parseGeminiExtraction,
  runGeminiExtraction,
  runEndpointExtraction,
} from "../../convex/courtOrderExtraction";
import {
  decideExtractionRoute,
  runCourtOrderExtractionPipeline,
  extractionProvenanceLabel,
  MAX_EXTRACTION_FILE_BYTES,
  RECORD_TEXT_LIMIT,
} from "../../src/utils/courtOrderExtractionClient";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolvePath(here, "../..");
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), "utf8");

const realFetch = globalThis.fetch;

function geminiResponse(resultJson: string, finishReason = "STOP") {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [{ finishReason, content: { parts: [{ text: resultJson }] } }],
    }),
  } as unknown as Response;
}

function providerError(status: number, message = "boom") {
  return {
    ok: false,
    status,
    json: async () => ({ error: { code: status, message } }),
  } as unknown as Response;
}

const SAMPLE_ORDER = {
  verbatimText:
    "It is hereby ORDERED that the Defendant shall file and serve his final written address within 14 days of this order.",
  orderType: "Order",
  madeOn: "2026-12-15",
  windowDays: 14,
  counting: "days",
  directives: ["file and serve final written address within 14 days"],
  endorsement: "Ordered in open court.",
  uncertaintyNotes: "",
};

// ─── 1. the verbatim contract ───────────────────────────────────────────────

describe("Chunk 1: the verbatim contract", () => {
  it("the instruction forbids re-wording, inventing and deadline arithmetic", () => {
    expect(VERBATIM_EXTRACTION_RULES).toContain("VERBATIM");
    expect(VERBATIM_EXTRACTION_RULES).toMatch(/NEVER paraphrase|never paraphrase/);
    expect(VERBATIM_EXTRACTION_RULES).toMatch(/NEVER invent|never invent/);
    expect(VERBATIM_EXTRACTION_RULES).toContain("never a certified copy");
    expect(VERBATIM_EXTRACTION_RULES).toMatch(/you never compute or append a deadline/);
  });

  it("the response schema constrains the model (verbatimText required, counting enum)", () => {
    const schema = extractionResponseSchema() as any;
    expect(schema.type).toBe("object");
    expect(schema.required).toContain("verbatimText");
    expect(schema.properties.counting.enum).toEqual(["days", "months", ""]);
    expect(schema.properties.windowDays.type).toBe("integer");
  });

  it("the record cap cuts only with an explicit marker, never silently", () => {
    const short = enforceRecordCap("within 14 days");
    expect(short).toEqual({ text: "within 14 days", truncated: false });
    const long = enforceRecordCap("x".repeat(RECORD_TEXT_LIMIT + 5));
    expect(long.truncated).toBe(true);
    expect(long.text).toContain("Truncated at the 20,000-character record limit");
  });

  it("RECORD_TEXT_LIMIT mirrors the record form's own cap", () => {
    expect(RECORD_TEXT_LIMIT).toBe(20_000);
  });
});

// ─── 2. the routes (text layer first, vision for scans) ─────────────────────

describe("Chunk 1: route decisions", () => {
  it("pdf/docx/txt ride the text layer first", () => {
    expect(decideExtractionRoute({ name: "order.pdf" })).toMatchObject({ route: "text", mimeType: "application/pdf" });
    expect(decideExtractionRoute({ name: "order.docx" })).toMatchObject({ route: "text" });
    expect(decideExtractionRoute({ name: "order.txt" })).toMatchObject({ route: "text", mimeType: "text/plain" });
    expect(decideExtractionRoute({ name: "scan", type: "application/pdf" })).toMatchObject({ route: "text" });
  });

  it("scans/images ride the file route (Gemini vision set)", () => {
    expect(decideExtractionRoute({ name: "scan.png" })).toMatchObject({ route: "file", mimeType: "image/png" });
    expect(decideExtractionRoute({ name: "scan.HEIC" })).toMatchObject({ route: "file", mimeType: "image/heic" });
    expect(decideExtractionRoute({ name: "photo", type: "image/jpeg" })).toMatchObject({ route: "file", mimeType: "image/jpeg" });
    expect(decideExtractionRoute({ name: "page.webp" })).toMatchObject({ route: "file", mimeType: "image/webp" });
  });

  it("unsupported types are refused with the manual-path escape", () => {
    const decision = decideExtractionRoute({ name: "order.xlsx" });
    expect(decision.route).toBe("unsupported");
    expect(decision.reason).toContain("Type or paste the order text");
  });
});

describe("Chunk 1: the extraction pipeline (injected deps)", () => {
  const makeFile = (name: string, type = "", size = 1024) =>
    ({ name, type, size }) as unknown as File;

  it("docx: text route — no upload, the text goes to the action, raw layer returned", async () => {
    const uploads: File[] = [];
    const calls: any[] = [];
    const outcome = await runCourtOrderExtractionPipeline(makeFile("order.docx"), {
      extractText: async () => ({ text: "ORDER: as prayed.", kind: "docx" }),
      uploadFile: async (f) => { uploads.push(f); return "sid"; },
      callExtract: async (args) => { calls.push(args); return { ...(SAMPLE_ORDER as any) } as any; },
    });
    expect(uploads.length).toBe(0);
    expect(calls[0].text).toBe("ORDER: as prayed.");
    expect(calls[0].storageId).toBeUndefined();
    expect(outcome.route).toBe("text");
    expect(outcome.rawTextLayer).toBe("ORDER: as prayed.");
    expect(outcome.downgradedToVision).toBe(false);
  });

  it("scanned pdf: honest text→file downgrade — the file rides storage + vision", async () => {
    const calls: any[] = [];
    const outcome = await runCourtOrderExtractionPipeline(makeFile("scan.pdf"), {
      extractText: async () => { throw new Error("No selectable text in this PDF — it may be a scan."); },
      uploadFile: async () => "storage-1",
      callExtract: async (args) => { calls.push(args); return { ...(SAMPLE_ORDER as any) } as any; },
    });
    expect(outcome.route).toBe("file");
    expect(outcome.downgradedToVision).toBe(true);
    expect(calls[0].storageId).toBe("storage-1");
    expect(calls[0].mimeType).toBe("application/pdf");
    expect(calls[0].text).toBeUndefined();
  });

  it("docx with no readable text: honest failure (never a fake downgrade)", async () => {
    await expect(runCourtOrderExtractionPipeline(makeFile("broken.docx"), {
      extractText: async () => { throw new Error("No text could be extracted"); },
      uploadFile: async () => "sid",
      callExtract: async () => ({ ...(SAMPLE_ORDER as any) } as any),
    })).rejects.toThrow(/No readable text could be pulled|paste the order text/);
  });

  it("images go straight to the file route", async () => {
    const calls: any[] = [];
    await runCourtOrderExtractionPipeline(makeFile("scan.jpg", "image/jpeg"), {
      extractText: async () => { throw new Error("not called"); },
      uploadFile: async () => "storage-2",
      callExtract: async (args) => { calls.push(args); return { ...(SAMPLE_ORDER as any) } as any; },
    });
    expect(calls[0].storageId).toBe("storage-2");
    expect(calls[0].mimeType).toBe("image/jpeg");
  });

  it("oversized files are refused before any upload, with the manual escape", async () => {
    let uploaded = 0;
    await expect(runCourtOrderExtractionPipeline(makeFile("huge.pdf", "application/pdf", MAX_EXTRACTION_FILE_BYTES + 1), {
      extractText: async () => { throw new Error("scan"); },
      uploadFile: async () => { uploaded += 1; return "sid"; },
      callExtract: async () => ({ ...(SAMPLE_ORDER as any) } as any),
    })).rejects.toThrow(/too large for AI extraction|paste the order text/);
    expect(uploaded).toBe(0);
  });

  it("unsupported files never reach the action", async () => {
    await expect(runCourtOrderExtractionPipeline(makeFile("table.xlsx"), {
      extractText: async () => ({ text: "x", kind: "txt" }),
      uploadFile: async () => "sid",
      callExtract: async () => ({ ...(SAMPLE_ORDER as any) } as any),
    })).rejects.toThrow(/AI extraction supports PDF|Type or paste/);
  });

  it("the provenance label discloses the route and the model", () => {
    expect(extractionProvenanceLabel({ provider: "gemini", model: "gemini-2.5-flash", mode: "file" } as any))
      .toMatch(/Gemini \(gemini-2\.5-flash\).*vision OCR/);
    expect(extractionProvenanceLabel({ provider: "endpoint", model: "m", mode: "text" } as any))
      .toMatch(/dedicated extraction endpoint.*text layer/);
  });
});

// ─── 3. the keys (S2) ───────────────────────────────────────────────────────

describe("Chunk 1: key resolution (S2)", () => {
  it("firm key wins; a fully-configured openai endpoint skips it", () => {
    expect(resolveExtractionApiKey(
      { firmGeminiApiKey: "firm-key", aiProvider: "gemini" },
      { GEMINI_API_KEY: "env-key" }
    )).toEqual({ apiKey: "firm-key", source: "firm" });
    expect(resolveExtractionApiKey(
      { firmGeminiApiKey: "firm-key", aiProvider: "openai-compatible", openaiBaseUrl: "https://llm.firm.example/v1" },
      { GEMINI_API_KEY: "env-key" }
    )).toEqual({ apiKey: "env-key", source: "env" });
    expect(resolveExtractionApiKey(null, { GEMINI_API_KEY: "env-key" })).toEqual({ apiKey: "env-key", source: "env" });
    expect(resolveExtractionApiKey(null, {})).toEqual({ apiKey: null, source: "env" });
  });
});

// ─── 4. the gemini route (mocked fetch) ─────────────────────────────────────

describe("Chunk 1: the Gemini extraction route", () => {
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("posts the schema-constrained call — key in the HEADER, never the URL", async () => {
    const calls: Array<{ url: string; headers: any; body: any }> = [];
    globalThis.fetch = (async (url: any, init: any) => {
      calls.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) });
      return geminiResponse(JSON.stringify(SAMPLE_ORDER));
    }) as any;

    const result = await runGeminiExtraction({
      apiKey: "secret-key",
      model: "gemini-2.5-flash",
      mode: "text",
      text: "It is hereby ORDERED…",
    });

    expect(calls[0].url).toContain("/v1beta/models/gemini-2.5-flash:generateContent");
    expect(calls[0].url).not.toContain("secret-key");
    expect(calls[0].headers["x-goog-api-key"]).toBe("secret-key");
    expect(calls[0].body.generationConfig.temperature).toBe(0.1);
    expect(calls[0].body.generationConfig.responseMimeType).toBe("application/json");
    expect(calls[0].body.generationConfig.responseSchema.properties.verbatimText).toBeDefined();
    // The instruction rides as the LAST text part, after the source.
    const parts = calls[0].body.contents[0].parts;
    expect(parts[parts.length - 1].text).toContain("VERBATIM");
    expect(result.provider).toBe("gemini");
    expect(result.verbatimText).toContain("hereby ORDERED");
  });

  it("file mode sends the scan as inlineData (mimeType + base64)", async () => {
    const bodies: any[] = [];
    globalThis.fetch = (async (_url: any, init: any) => {
      bodies.push(JSON.parse(init.body));
      return geminiResponse(JSON.stringify(SAMPLE_ORDER));
    }) as any;
    await runGeminiExtraction({
      apiKey: "k",
      model: "gemini-2.5-flash",
      mode: "file",
      mimeType: "application/pdf",
      fileBase64: "QUJD",
    });
    const part = bodies[0].contents[0].parts[0];
    expect(part.inlineData).toEqual({ mimeType: "application/pdf", data: "QUJD" });
  });

  it("provider errors map to the honest, actionable messages", async () => {
    globalThis.fetch = (async () => providerError(403, "API key leaked")) as any;
    await expect(runGeminiExtraction({ apiKey: "k", model: "m", mode: "text", text: "x" }))
      .rejects.toThrow(/needs to be rotated/);
    globalThis.fetch = (async () => providerError(429, "resource exhausted")) as any;
    await expect(runGeminiExtraction({ apiKey: "k", model: "m", mode: "text", text: "x" }))
      .rejects.toThrow(/rate-limited/);
  });

  it("honest failures: safety block, empty candidates, malformed JSON", async () => {
    globalThis.fetch = (async () => geminiResponse("", "SAFETY")) as any;
    await expect(runGeminiExtraction({ apiKey: "k", model: "m", mode: "text", text: "x" }))
      .rejects.toThrow(/could not read this document|paste the order text/);
    globalThis.fetch = (async () => ({ ok: true, status: 200, json: async () => ({ candidates: [] }) })) as any;
    await expect(runGeminiExtraction({ apiKey: "k", model: "m", mode: "text", text: "x" }))
      .rejects.toThrow(/empty extraction|paste the order text/);
    globalThis.fetch = (async () => geminiResponse("not json at all")) as any;
    await expect(runGeminiExtraction({ apiKey: "k", model: "m", mode: "text", text: "x" }))
      .rejects.toThrow(/malformed|paste the order text/);
  });

  it("markdown-fenced JSON is stripped before parsing", async () => {
    globalThis.fetch = (async () => geminiResponse("```json\n" + JSON.stringify(SAMPLE_ORDER) + "\n```")) as any;
    const result = await runGeminiExtraction({ apiKey: "k", model: "m", mode: "text", text: "x" });
    expect(result.fields.windowDays).toBe(14);
  });
});

// ─── 5. the privacy fallback (the dedicated endpoint) ───────────────────────

describe("Chunk 1: the dedicated-endpoint fallback (privacy routing)", () => {
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("routes EVERY call to the configured endpoint — never to Gemini — with the documented contract", async () => {
    const calls: Array<{ url: string; headers: any; body: any }> = [];
    globalThis.fetch = (async (url: any, init: any) => {
      calls.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) });
      return {
        ok: true,
        status: 200,
        json: async () => ({ ...SAMPLE_ORDER }),
      } as unknown as Response;
    }) as any;

    const result = await runEndpointExtraction({
      url: "https://ocr.firm.internal/extract",
      key: "endpoint-key",
      mode: "file",
      fileName: "scan.pdf",
      mimeType: "application/pdf",
      fileBase64: "QUJD",
    });

    expect(calls[0].url).toBe("https://ocr.firm.internal/extract");
    expect(calls[0].headers.Authorization).toBe("Bearer endpoint-key");
    expect(calls[0].body.mode).toBe("file");
    expect(calls[0].body.fileBase64).toBe("QUJD");
    expect(calls[0].body.instruction).toContain("VERBATIM");
    expect(result.provider).toBe("endpoint");
    expect(result.verbatimText).toContain("hereby ORDERED");
  });

  it("accepts the minimal { text } response shape", async () => {
    globalThis.fetch = (async () => ({
      ok: true,
      status: 200,
      json: async () => ({ text: "Ordered as prayed." }),
    })) as any;
    const result = await runEndpointExtraction({
      url: "https://ocr.firm.internal/extract",
      key: "k",
      mode: "text",
      fileName: "o.txt",
      text: "Ordered as prayed.",
    });
    expect(result.verbatimText).toBe("Ordered as prayed.");
    expect(result.fields.orderType).toBeNull();
  });

  it("endpoint errors map through the same friendly contract", async () => {
    globalThis.fetch = (async () => providerError(500, "overloaded")) as any;
    await expect(runEndpointExtraction({
      url: "https://ocr.firm.internal/extract",
      key: "k",
      mode: "text",
      fileName: "o.txt",
      text: "x",
    })).rejects.toThrow(/temporary problem/);
  });
});

// ─── 6. normalization (the fields the document states — never guesses) ──────

describe("Chunk 1: normalization — never a guess", () => {
  it("blank/absent fields become null, not invented values", () => {
    const result = normalizeExtraction(
      { verbatimText: "Ordered as prayed.", orderType: "", madeOn: "", windowDays: 0, counting: "", directives: [], endorsement: "", uncertaintyNotes: "" },
      { provider: "gemini", model: "m", mode: "text" }
    );
    expect(result.fields).toEqual({ orderType: null, madeOn: null, windowDays: null, counting: null, directives: [], endorsement: null });
  });

  it("windowDays only survives as a positive integer; bad counting is dropped", () => {
    const result = normalizeExtraction(
      { verbatimText: "x", windowDays: 21, counting: "fortnights" },
      { provider: "gemini", model: "m", mode: "text" }
    );
    expect(result.fields.windowDays).toBe(21);
    expect(result.fields.counting).toBeNull();
    const bad = normalizeExtraction(
      { verbatimText: "x", windowDays: -3, counting: "days" },
      { provider: "gemini", model: "m", mode: "text" }
    );
    expect(bad.fields.windowDays).toBeNull();
  });

  it("empty verbatim text is an honest failure, not an empty record", () => {
    expect(() => normalizeExtraction({ verbatimText: "  " }, { provider: "gemini", model: "m", mode: "text" }))
      .toThrow(/could not find order text|paste the order text/);
  });

  it("directives survive as trimmed strings; noise is filtered", () => {
    const result = normalizeExtraction(
      { verbatimText: "x", directives: ["Pay ₦2,000,000.", " ", "Serve within 7 days"] },
      { provider: "gemini", model: "m", mode: "text" }
    );
    expect(result.fields.directives).toEqual(["Pay ₦2,000,000.", "Serve within 7 days"]);
  });

  it("a >20k verbatim text is cut with the explicit marker", () => {
    const result = normalizeExtraction(
      { verbatimText: "y".repeat(21_000) },
      { provider: "gemini", model: "m", mode: "text" }
    );
    expect(result.verbatimText).toContain("Truncated at the 20,000-character record limit");
  });
});

// ─── 7. the guard stays truthful (nothing writes, nothing re-words) ─────────

describe("Chunk 1: the sole-writer guard and the record path stay untouched", () => {
  const server = read("convex/courtOrderExtraction.ts");
  const hook = read("src/hooks/useCourtOrderExtraction.ts");
  const clientUtil = read("src/utils/courtOrderExtractionClient.ts");
  const card = read("src/components/details/CourtOrdersCard.tsx");
  const filing = read("src/hooks/useProcessFiling.ts");

  it("the extraction module mentions no court-order table and imports no record family", () => {
    expect(server).not.toContain("court_orders");
    expect(server).not.toContain("court_order_events");
    expect(server).not.toContain("./courtOrders");
  });

  it("the client half adds no api.courtOrders consumer", () => {
    expect(hook).not.toContain("api.courtOrders");
    expect(clientUtil).not.toContain("api.courtOrders");
    expect(hook).toContain("api.courtOrderExtraction.extract");
  });

  it("the action is session-gated and rate-limited, key in header", () => {
    expect(server).toContain("lookupUserByTokenHash");
    expect(server).toContain("consumeRateLimit");
    expect(server).toContain('"x-goog-api-key"');
  });

  it("the review panel: consent gate, Accept/Edit, non-certified notice, provenance", () => {
    expect(card).toContain("practicepro_ai_consent");
    expect(card).toContain("Extract with AI");
    expect(card).toContain("Use extracted text");
    expect(card).toContain("never a certified copy");
    expect(card).toContain("checked against the enrolled order");
    expect(card).toContain("extractionProvenanceLabel");
    expect(card).toContain("applyExtraction");
  });

  it("the reviewed text reaches the record ONLY as a form prefill", () => {
    // The card applies the draft into its own form state…
    expect(card).toContain("description: extraction.draft.text");
    // …and the archive metadata carries the human-review provenance.
    expect(card).toContain("editedAfterExtraction");
    expect(filing).toContain("interface ProcessFilingExtraction");
    expect(filing).toContain("reviewedAt: string");
    expect(filing).toContain("editedAfterExtraction: boolean");
  });
});
