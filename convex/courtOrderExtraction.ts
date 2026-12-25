"use node";

/**
 * VEGA CHUNK 1 (the §7 scoped plan, 2026-12-20) — COURT ORDER EXTRACTION.
 * ─────────────────────────────────────────────────────────────────────────
 * One action that reads an uploaded court-order document (PDF text layer,
 * DOCX text, or Gemini vision OCR for scans/images) and returns the order
 * text VERBATIM plus the structured fields the document itself states —
 * for counsel to review on the record form and explicitly Accept / Edit
 * BEFORE anything is saved. This module WRITES NOTHING: no record is born
 * here, no table is touched — the reviewed text prefills the standalone
 * record form, which goes through the sanctioned record path (the C1
 * sole-writer family). Manual typing/pasting stays available throughout.
 *
 * ── PROVIDER ROUTING (the owner's decision, 2026-12-20) ──────────────────
 * DEFAULT  — Gemini (the platform/firm key, same S2 custody as every other
 *            server AI surface): strict verbatim-extraction instruction,
 *            low temperature, JSON-schema constrained output.
 * FALLBACK — when COURT_ORDER_EXTRACTION_PROVIDER=endpoint, every call is
 *            routed to a dedicated / zero-retention / self-hosted endpoint
 *            instead (for firms or clients that prohibit sending sensitive
 *            court orders to a general LLM endpoint). Contract documented
 *            on runEndpointExtraction below. The response always carries
 *            WHICH route served the extraction, so the UI can disclose it.
 * Tesseract is deliberately NOT in the critical path (kept out per owner).
 *
 * ── NON-NEGOTIABLES carried from the audit round ─────────────────────────
 * 1. VERBATIM: the instruction forbids re-wording, summarising, completing
 *    or reordering; the model may never invent a date, deadline, rule
 *    citation or directive the document does not state (the determinism
 *    honesty contract — same spine as the deadline engine).
 * 2. OCR IS NEVER A CERTIFIED COPY: the result carries provenance
 *    (provider/model/mode) that the UI renders next to the standing
 *    "check against the enrolled order" notice; the archived document's
 *    metadata records that the text arrived via extraction + human review.
 * 3. HONEST FAILURES: safety-blocked, empty, malformed or oversized
 *    extractions are errors — never a fake success, never a guess.
 * 4. Key custody (S2): the key rides the x-goog-api-key HEADER, never a
 *    URL; firm keys are read server-side and never round-trip.
 */

import { action } from "./_generated/server";
import { internal } from "./_generated/api";
import { v, ConvexError } from "convex/values";
import { sha256Hex } from "./sha256";

/** The normalized extraction result handed to the review screen. */
export interface ExtractionResult {
  /** Which route served this extraction — disclosed in the UI. */
  provider: "gemini" | "endpoint";
  /** Model label (e.g. gemini-2.5-flash) or the endpoint's model tag. */
  model: string;
  /** 'text' = text-layer/DOCX input, 'file' = scan/image vision OCR. */
  mode: "text" | "file";
  /** The operative order text, verbatim (never re-worded by the model). */
  verbatimText: string;
  /** Structured fields — only what the document states; null when not. */
  fields: {
    orderType: string | null;
    madeOn: string | null;
    windowDays: number | null;
    counting: "days" | "months" | null;
    directives: string[];
    endorsement: string | null;
  };
  /** The model's own uncertainty notes (empty when confident). */
  notes: string;
}

/** The record's own description cap — verbatim text beyond it is cut with
 *  an explicit marker line (never silently; see enforceRecordCap). */
export const RECORD_TEXT_LIMIT = 20_000;
export const RECORD_TEXT_CUT_MARKER =
  "\n\n[Truncated at the 20,000-character record limit — the remainder must be checked against the enrolled order.]";

/** The raw source-text cap for the text route (pdfjs already stops at 60k). */
const MAX_SOURCE_TEXT_CHARS = 120_000;
/** The file-bytes cap for the vision route (the client picker allows 10MB). */
const MAX_FILE_BYTES = 8_000_000;

/** Gemini file-mode understands exactly these (the ALDIA supported set). */
const SUPPORTED_FILE_MIMES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/heic",
  "image/heif",
];

export function supportedFileMime(mime: string): boolean {
  return SUPPORTED_FILE_MIMES.includes(String(mime || "").toLowerCase());
}

// ─── The strict verbatim instruction ────────────────────────────────────────

/**
 * The extraction instruction. Every line is a hard rule: the model is a
 * transcription engine, not a lawyer — it never re-words, never invents,
 * and its output is always a working copy for human review.
 */
export const VERBATIM_EXTRACTION_RULES = [
  "You are a court-order transcription engine for a Nigerian litigation practice management system.",
  "Extract the court order from the provided document VERBATIM.",
  "",
  "NON-NEGOTIABLE RULES:",
  "1. Copy the operative order EXACTLY as written — parties, dates, directives, deontic terms (shall / may / is hereby ordered), endorsements, signature blocks and schedules. NEVER paraphrase, summarise, correct spelling, complete abbreviations, normalise or reorder anything.",
  "2. NEVER invent or infer anything: no date, rule citation, deadline or directive that the document does not state. If a structured field is not stated, return an empty string or 0 — never a guess.",
  "3. If the document contains several orders, rulings or directions, extract EVERY operative paragraph, in document order.",
  "4. Preserve the original line breaks, numbering and punctuation of the operative text.",
  "5. windowDays/counting: only when the order itself grants a numeric compliance window (e.g. 'within 14 days' → windowDays 14, counting 'days'). The deadline arithmetic is done by the practice's own engine later — you never compute or append a deadline.",
  "6. Your output is a working copy that counsel will review and edit before anything is saved. It is never a certified copy of the enrolled order.",
  "",
  "Return JSON matching the provided schema exactly.",
].join("\n");

/** The JSON-schema the response is constrained to (REST shape). */
export function extractionResponseSchema(): Record<string, unknown> {
  return {
    type: "object",
    properties: {
      verbatimText: {
        type: "string",
        description:
          "The operative order text, VERBATIM — original wording, dates, parties, numbering and punctuation preserved exactly.",
      },
      orderType: {
        type: "string",
        description: "The instrument as the document labels it (Order / Ruling / Judgment / Direction / Decree). Empty string when not stated.",
      },
      madeOn: {
        type: "string",
        description: "The day the court made the order, as YYYY-MM-DD exactly as the document states it. Empty string when not stated.",
      },
      windowDays: {
        type: "integer",
        description: "The numeric compliance window the ORDER ITSELF grants (e.g. 14 for 'within 14 days'). 0 when none.",
      },
      counting: {
        type: "string",
        enum: ["days", "months", ""],
        description: "'days' or 'months' for the stated window; empty string when no window is stated.",
      },
      directives: {
        type: "array",
        items: { type: "string" },
        description: "Each operative directive of the order, in document order, verbatim.",
      },
      endorsement: {
        type: "string",
        description: "The endorsement / recording note as written, verbatim. Empty string when none.",
      },
      uncertaintyNotes: {
        type: "string",
        description: "Only where reading was uncertain (poor scan quality, unclear stamp): what counsel must double-check. Empty string when confident.",
      },
    },
    required: ["verbatimText"],
  } as Record<string, unknown>;
}

// ─── Pure helpers (unit-tested) ─────────────────────────────────────────────

/**
 * Key resolution — mirrors the S2 priority of every server AI surface:
 * the caller's firm key (server-side custody, skipped when the firm is
 * FULLY configured for its own openai-compatible endpoint) → the platform
 * env key. Never returns key material to any client.
 */
export function resolveExtractionApiKey(
  firmAi: { firmGeminiApiKey?: string | null; aiProvider?: string | null; openaiBaseUrl?: string | null } | null,
  env: { GEMINI_API_KEY?: string; GEMINI_DEMO_KEY?: string }
): { apiKey: string | null; source: "firm" | "env" } {
  const openaiFullyConfigured =
    firmAi?.aiProvider === "openai-compatible" && !!(firmAi?.openaiBaseUrl || "").trim();
  const firmKey = openaiFullyConfigured ? "" : (firmAi?.firmGeminiApiKey || "").trim();
  if (firmKey) return { apiKey: firmKey, source: "firm" };
  const envKey = (env.GEMINI_API_KEY || env.GEMINI_DEMO_KEY || "").trim();
  return { apiKey: envKey || null, source: "env" };
}

/** Friendly provider-error mapping — the same contract as the AI proxy. */
export function mapExtractionProviderError(status: number, msg: string): string {
  const t = String(msg || "").toLowerCase();
  if (status === 401 || status === 403 || t.includes("leaked") || t.includes("permission_denied") || t.includes("api key")) {
    return "AI is temporarily unavailable — the platform's AI key needs to be rotated. Please try again once it's updated.";
  }
  if (status === 429) {
    return "The AI service is rate-limited right now. Please wait a moment and try again.";
  }
  if (status >= 500) {
    return "The AI service had a temporary problem. Please try again in a moment.";
  }
  return `AI request failed: ${String(msg || "").slice(0, 160)}`;
}

/** Strip markdown fences the model may add despite the JSON mime type. */
function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return fenced ? fenced[1] : trimmed;
}

/** The 20,000-character record cap, applied with an explicit marker. */
export function enforceRecordCap(text: string): { text: string; truncated: boolean } {
  if (text.length <= RECORD_TEXT_LIMIT) return { text, truncated: false };
  return { text: text.slice(0, RECORD_TEXT_LIMIT) + RECORD_TEXT_CUT_MARKER, truncated: true };
}

/** The parsed model output → the normalized result handed to the review. */
export function normalizeExtraction(
  parsed: Record<string, unknown>,
  meta: { provider: "gemini" | "endpoint"; model: string; mode: "text" | "file" }
): ExtractionResult {
  const verbatimRaw = String(parsed.verbatimText ?? parsed.text ?? "").trim();
  if (!verbatimRaw) {
    throw new ConvexError(
      "The AI could not find order text in this document. Check the file — or type / paste the order text manually (the form stays editable throughout)."
    );
  }
  const capped = enforceRecordCap(verbatimRaw);
  const windowDaysRaw = Number(parsed.windowDays ?? 0);
  const countingRaw = String(parsed.counting ?? "");
  const directivesRaw = Array.isArray(parsed.directives) ? parsed.directives : [];
  return {
    provider: meta.provider,
    model: meta.model,
    mode: meta.mode,
    verbatimText: capped.text,
    fields: {
      orderType: String(parsed.orderType ?? "").trim() || null,
      madeOn: String(parsed.madeOn ?? "").trim() || null,
      windowDays: Number.isFinite(windowDaysRaw) && windowDaysRaw > 0 ? Math.floor(windowDaysRaw) : null,
      counting: countingRaw === "days" || countingRaw === "months" ? countingRaw : null,
      directives: directivesRaw.map((d) => String(d ?? "").trim()).filter(Boolean),
      endorsement: String(parsed.endorsement ?? "").trim() || null,
    },
    notes: String(parsed.uncertaintyNotes ?? parsed.notes ?? "").trim(),
  };
}

/** Parse the model's JSON response into the normalized extraction. */
export function parseGeminiExtraction(
  payload: Record<string, any>,
  meta: { provider: "gemini" | "endpoint"; model: string; mode: "text" | "file" }
): ExtractionResult {
  const finish = String(payload?.candidates?.[0]?.finishReason ?? "STOP");
  if (finish !== "STOP") {
    throw new ConvexError(
      `The AI could not read this document (finish reason: ${finish}). Type or paste the order text instead — the form stays editable throughout.`
    );
  }
  const parts: Array<{ text?: string }> = payload?.candidates?.[0]?.content?.parts ?? [];
  const raw = parts.map((p) => String(p.text ?? "")).join("");
  if (!raw.trim()) {
    throw new ConvexError(
      "The AI returned an empty extraction. Type or paste the order text instead — the form stays editable throughout."
    );
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(stripJsonFences(raw));
  } catch {
    throw new ConvexError(
      "The AI's extraction came back malformed. Try again — or type / paste the order text manually."
    );
  }
  return normalizeExtraction(parsed, meta);
}

// ─── The provider calls ─────────────────────────────────────────────────────

/**
 * GEMINI ROUTE (the owner's default): one generateContent call, file-mode
 * (inlineData) for scans/images, text-mode for text-layer/DOCX input,
 * JSON-schema constrained, temperature 0.1, key in the HEADER (never URL).
 */
export async function runGeminiExtraction(params: {
  apiKey: string;
  model: string;
  mode: "text" | "file";
  mimeType?: string;
  text?: string;
  fileBase64?: string;
  fetchImpl?: typeof fetch;
}): Promise<ExtractionResult> {
  const { apiKey, model, mode, mimeType, text, fileBase64 } = params;
  const doFetch = params.fetchImpl ?? fetch;

  const parts: Array<Record<string, unknown>> = [];
  if (mode === "file") {
    parts.push({ inlineData: { mimeType: mimeType || "application/pdf", data: fileBase64 } });
  } else {
    parts.push({ text: text || "" });
  }
  parts.push({ text: VERBATIM_EXTRACTION_RULES });

  const body = {
    contents: [{ role: "user", parts }],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: "application/json",
      responseSchema: extractionResponseSchema(),
    },
    safetySettings: [
      { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_NONE" },
      { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_NONE" },
      { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_NONE" },
      { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_NONE" },
      { category: "HARM_CATEGORY_CIVIC_INTEGRITY", threshold: "BLOCK_NONE" },
    ],
  };

  // S2: NO key in the URL — x-goog-api-key header.
  const response = await doFetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify(body),
    }
  );

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({} as Record<string, any>));
    const msg = String(errorData.error?.message || (response as any).statusText || "");
    throw new ConvexError(mapExtractionProviderError(response.status, msg));
  }

  const data = (await response.json()) as Record<string, any>;
  return parseGeminiExtraction(data, { provider: "gemini", model, mode });
}

/**
 * PRIVACY / COMPLIANCE FALLBACK (the owner's routing decision): when
 * COURT_ORDER_EXTRACTION_PROVIDER=endpoint, extraction goes to a dedicated
 * / zero-retention hosted API or self-hosted OCR service instead of
 * Gemini. CONTRACT (documented for whoever operates the endpoint):
 *   POST  COURT_ORDER_EXTRACTION_ENDPOINT_URL
 *   Headers: Authorization: Bearer COURT_ORDER_EXTRACTION_ENDPOINT_KEY,
 *            Content-Type: application/json
 *   Body:    { fileName, mimeType, mode: 'text'|'file',
 *              text?, fileBase64?, instruction }
 *   Response JSON: { verbatimText, orderType?, madeOn?, windowDays?,
 *                    counting?, directives?, endorsement?, notes? }
 *                  — or minimally { text }.
 */
export async function runEndpointExtraction(params: {
  url: string;
  key: string;
  model?: string;
  mode: "text" | "file";
  fileName: string;
  mimeType?: string;
  text?: string;
  fileBase64?: string;
  fetchImpl?: typeof fetch;
}): Promise<ExtractionResult> {
  const { url, key, mode, fileName, mimeType, text, fileBase64 } = params;
  const doFetch = params.fetchImpl ?? fetch;
  const response = await doFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      fileName,
      mimeType: mimeType || null,
      mode,
      text: mode === "text" ? text || "" : undefined,
      fileBase64: mode === "file" ? fileBase64 || "" : undefined,
      instruction: VERBATIM_EXTRACTION_RULES,
    }),
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({} as Record<string, any>));
    const msg = String(errorData.error?.message || errorData.message || (response as any).statusText || "");
    throw new ConvexError(mapExtractionProviderError(response.status, msg));
  }
  const data = (await response.json()) as Record<string, any>;
  return normalizeExtraction(data, {
    provider: "endpoint",
    model: params.model || "configured endpoint",
    mode,
  });
}

// ─── The action ─────────────────────────────────────────────────────────────

/**
 * PUBLIC ACTION — extract a court order's text for review. Session-gated
 * (bearer token only), rate-limited, writes NOTHING anywhere.
 */
export const extract = action({
  args: {
    sessionToken: v.optional(v.string()),
    /** Text-route input: the text layer already extracted client-side. */
    text: v.optional(v.string()),
    /** File-route input: a Convex storage id for the uploaded scan/image/PDF. */
    storageId: v.optional(v.string()),
    fileName: v.string(),
    mimeType: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<ExtractionResult> => {
    // ── Auth: possession of a live bearer session — never caller identity.
    const token = String(args.sessionToken || "");
    if (!token) throw new ConvexError("Unauthorized: a valid session is required.");
    const user: any = await ctx.runQuery(internal.sessions.lookupUserByTokenHash, {
      tokenHash: sha256Hex(token),
    });
    if (!user) throw new ConvexError("Unauthorized: a valid session is required.");

    // ── Per-user throttle: extractions are expensive (vision OCR of scans).
    const allowed = await ctx.runMutation(internal.securityHelpers.consumeRateLimit, {
      key: `court_order_extraction:${user._id}`,
      maxRequests: 20,
      windowMs: 300_000,
    });
    if (!allowed) {
      throw new ConvexError("Rate limit exceeded — please wait a moment and try again.");
    }

    // ── Input: exactly one route.
    const hasText = typeof args.text === "string" && args.text.trim().length > 0;
    const hasStorage = typeof args.storageId === "string" && !!args.storageId.trim();
    if (hasText === hasStorage) {
      throw new ConvexError("Provide exactly one extraction input — the document text or the stored file.");
    }
    const mode: "text" | "file" = hasText ? "text" : "file";
    if (hasText && String(args.text).length > MAX_SOURCE_TEXT_CHARS) {
      throw new ConvexError("The document text is too large to extract from (120 KB limit).");
    }

    let fileBase64: string | undefined;
    let mimeType: string | undefined;
    if (mode === "file") {
      mimeType = String(args.mimeType || "").toLowerCase();
      if (!supportedFileMime(mimeType)) {
        throw new ConvexError(
          "Unsupported file type for AI extraction — use a PDF, PNG, JPEG, WEBP or HEIC scan, or a text-based document."
        );
      }
      const url = await ctx.storage.getUrl(args.storageId as string);
      if (!url) throw new ConvexError("The uploaded file could not be found — attach it again.");
      const res = await fetch(url);
      if (!res.ok) throw new ConvexError("The uploaded file could not be read — attach it again.");
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength > MAX_FILE_BYTES) {
        throw new ConvexError(
          "This scan is too large for AI extraction (8 MB limit). Split it into pages, or type / paste the order text manually."
        );
      }
      fileBase64 = buf.toString("base64");
    }

    // ── Provider routing (the owner's decision): Gemini first; a
    //    configured dedicated endpoint takes EVERY call when set.
    const providerEnv = String(process.env.COURT_ORDER_EXTRACTION_PROVIDER || "gemini").toLowerCase();
    if (providerEnv === "endpoint") {
      const url = String(process.env.COURT_ORDER_EXTRACTION_ENDPOINT_URL || "").trim();
      const key = String(process.env.COURT_ORDER_EXTRACTION_ENDPOINT_KEY || "").trim();
      if (!url || !key) {
        throw new ConvexError(
          "Extraction is set to route to the firm's dedicated endpoint, but that endpoint is not configured yet. Set COURT_ORDER_EXTRACTION_ENDPOINT_URL / _KEY, or remove the endpoint routing."
        );
      }
      return await runEndpointExtraction({
        url,
        key,
        model: process.env.COURT_ORDER_EXTRACTION_ENDPOINT_MODEL || undefined,
        mode,
        fileName: args.fileName,
        mimeType,
        text: args.text,
        fileBase64,
      });
    }

    // ── GEMINI ROUTE — same S2 key custody as every server AI surface.
    const firmAi: any = user.firmId
      ? await ctx.runQuery(internal.ai.getFirmAiSettingsInternal, { firmId: String(user.firmId) })
      : null;
    const { apiKey } = resolveExtractionApiKey(firmAi, {
      GEMINI_API_KEY: process.env.GEMINI_API_KEY,
      GEMINI_DEMO_KEY: process.env.GEMINI_DEMO_KEY,
    });
    if (!apiKey) {
      throw new ConvexError(
        "AI is not configured yet — the platform AI key is being set up. Please try again shortly, or type / paste the order text manually."
      );
    }
    const model = String(process.env.COURT_ORDER_EXTRACTION_MODEL || "gemini-2.5-flash").trim();
    return await runGeminiExtraction({
      apiKey,
      model,
      mode,
      mimeType,
      text: args.text,
      fileBase64,
    });
  },
});
