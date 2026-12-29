/**
 * ALOA shared intelligence — the extraction engine.
 *
 * One engine, three interfaces. Ask sends a typed message, Vox sends a
 * transcript (with diarization), Court sends a captured endorsement or
 * proceeding. Each arrives through `normalizeInput`, which preserves the
 * original content and stamps source metadata, and leaves through the same
 * validated `AloaExtraction` shape.
 *
 * The engine is model-agnostic: the caller supplies a `complete` function
 * (client geminiService, a Convex action, or a test double). It never talks to
 * a provider directly, so the same logic runs in the browser, on the server
 * and under unit tests.
 *
 * Non-negotiables:
 *  - A parse/schema failure returns an EMPTY extraction plus the error. It
 *    never fabricates entities to fill the shape.
 *  - Client assertions are allegations, never facts.
 *  - Nothing is invented to fill `missingInformation` — that field lists what
 *    is genuinely absent.
 */

import {
  ALOA_EXTRACTION_SCHEMA_VERSION,
  emptyExtraction,
  validateExtraction,
  type AloaExtraction,
  type AloaInterface,
} from './extractionSchema';

export type CompleteFn = (opts: { system: string; user: string }) => Promise<string>;

export interface ExtractOptions {
  interface: AloaInterface;
  /** Capture id (Vox/Court) or message id (Ask). */
  ref?: string;
  capturedAt?: string;
  /** Pluggable completion — keeps the engine provider-agnostic and testable. */
  complete: CompleteFn;
  /** Optional caller deadline; the engine does not invent its own timeout. */
  signal?: AbortSignal;
}

export interface ExtractResult {
  extraction: AloaExtraction;
  /** Populated when the model output could not be parsed/validated. */
  parseError?: string;
  /** True when the engine produced a usable (non-empty) extraction. */
  ok: boolean;
}

/** Normalised input shared by all three interfaces. */
export interface NormalisedInput {
  interface: AloaInterface;
  ref?: string;
  capturedAt?: string;
  /** The original content, unedited. */
  content: string;
  /** Optional interface-specific hint (e.g. speaker turns, court registry). */
  hint?: string;
}

/** Build the normalised input for an interface. Content is never rewritten. */
export function normalizeInput(
  interfaceName: AloaInterface,
  content: string,
  meta: { ref?: string; capturedAt?: string; hint?: string } = {}
): NormalisedInput {
  return {
    interface: interfaceName,
    ref: meta.ref,
    capturedAt: meta.capturedAt,
    content: String(content ?? ''),
    hint: meta.hint,
  };
}

const SYSTEM_PROMPT = `You are the shared legal-context engine inside Practice Pro Suite (ALOA). You read one lawyer instruction — typed in Ask, spoken in Vox, or captured in Court — and return a STRUCTURED JSON object describing what was said. You never answer the legal question and never draft anything.

Return ONLY a JSON object with exactly these keys:
{"schemaVersion":${ALOA_EXTRACTION_SCHEMA_VERSION},"summary":string,"people":[{"name":string,"role":"client"|"opposing_party"|"counsel"|"judge"|"witness"|"other","mention":"established"|"alleged"|"unknown","represented":string,"confidence":number,"quote":string}],"organisations":[{"name":string,"kind":"firm"|"court"|"company"|"agency"|"other","mention":"established"|"alleged"|"unknown","quote":string}],"matters":[{"reference":string,"suitNumber":string,"court":string,"jurisdiction":string,"resolved":boolean,"confidence":number,"quote":string}],"dates":[{"date":string,"raw":string,"kind":"event"|"deadline"|"filed"|"hearing"|"follow_up"|"other","precision":"day"|"month"|"year"|"unknown","quote":string}],"events":[{"description":string,"date":string,"alleged":boolean,"quote":string}],"facts":[{"text":string,"established":boolean,"quote":string}],"allegations":[{"text":string,"assertedBy":string,"quote":string}],"legalIssues":[string],"evidence":[{"description":string,"status":"mentioned"|"expected"|"received"|"filed","quote":string}],"documents":[{"description":string,"status":"mentioned"|"expected"|"received"|"drafted","quote":string}],"requestedActions":[{"action":string,"forParty":string,"confidence":number,"quote":string}],"actionsTaken":[string],"recommendations":[string],"nextSteps":[string],"missingInformation":[string],"uncertainties":[string],"relationships":[{"from":string,"to":string,"relation":string}],"chronology":[{"date":string,"event":string,"alleged":boolean}]}

RULES — these are legal-work rules, not style preferences:
1. NEVER invent a name, date, suit number, court, fact or document. If it is not in the text, leave it out.
2. Keep what a CLIENT or WITNESS SAYS apart from what is ESTABLISHED. "He says the contractor started building" is an ALLEGATION (alleged:true, mention:"alleged"), not a fact. Established facts carry established:true.
3. Keep the LAWYER'S INSTRUCTION apart from the events: "he wants us to investigate" is a requestedAction, not a fact.
4. Record what is MISSING (property identification, parties, dates, title documents, existing proceedings) in missingInformation — never fill it in.
5. Quote the exact words you rely on in "quote" where possible. Provenance matters more than polish.
6. Use empty arrays when a category has nothing. Do not write "N/A" or "none".
7. Dates you cannot resolve to a calendar day go in "raw" with precision "unknown" (e.g. "Friday", "last week").
8. If the text is a greeting or contains no legal content, return an object with a short summary and empty arrays.`;

/** Parse the model's JSON, tolerating code fences and leading prose. */
export function parseExtractionJson(text: string): unknown {
  const raw = String(text ?? '').trim();
  if (!raw) throw new Error('empty extraction response');
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start === -1 || end <= start) throw new Error('no JSON object in extraction response');
    return JSON.parse(candidate.slice(start, end + 1));
  }
}

/**
 * Run the shared extraction for one turn.
 *
 * The caller supplies the completion function; the engine owns the prompt,
 * the parsing and the validation. A failure is returned, never thrown, so a
 * broken extraction cannot take the chat turn down with it.
 */
export async function extractLegalContext(
  input: NormalisedInput,
  opts: Omit<ExtractOptions, 'interface' | 'ref' | 'capturedAt'> & {
    interface?: AloaInterface;
    ref?: string;
    capturedAt?: string;
  }
): Promise<ExtractResult> {
  const source = {
    interface: input.interface,
    ref: input.ref ?? opts.ref,
    capturedAt: input.capturedAt ?? opts.capturedAt,
  };
  const empty = emptyExtraction(source);
  if (!input.content.trim()) {
    return { extraction: empty, ok: false, parseError: 'empty input' };
  }

  const user = [
    `SOURCE INTERFACE: ${input.interface}`,
    input.hint ? `INTERFACE CONTEXT: ${input.hint}` : null,
    'LAWYER INSTRUCTION (verbatim, do not rewrite):',
    '"""',
    input.content.slice(0, 20_000),
    '"""',
    'Return the JSON object now.',
  ]
    .filter(Boolean)
    .join('\n');

  let response: string;
  try {
    response = await opts.complete({ system: SYSTEM_PROMPT, user });
  } catch (err: any) {
    return {
      extraction: empty,
      ok: false,
      parseError: `completion failed: ${String(err?.message || err)}`,
    };
  }

  try {
    const parsed = parseExtractionJson(response);
    const validated = validateExtraction(parsed, source);
    if (!validated.ok || !validated.value) {
      return {
        extraction: empty,
        ok: false,
        parseError: validated.errors.join('; ') || 'invalid extraction',
      };
    }
    const hasContent =
      validated.value.summary.trim().length > 0 ||
      validated.value.people.length > 0 ||
      validated.value.events.length > 0 ||
      validated.value.requestedActions.length > 0 ||
      validated.value.missingInformation.length > 0;
    return { extraction: validated.value, ok: hasContent };
  } catch (err: any) {
    return {
      extraction: empty,
      ok: false,
      parseError: `parse failed: ${String(err?.message || err)}`,
    };
  }
}

/** Compact, deterministic rendering of an extraction for a model prompt. */
export function formatExtractionForPrompt(extraction: AloaExtraction): string {
  if (!extraction) return '';
  const lines: string[] = ['[SHARED LEGAL CONTEXT EXTRACTED FROM THIS TURN]'];
  if (extraction.summary) lines.push(`Summary: ${extraction.summary}`);
  if (extraction.people.length) {
    lines.push(
      `People: ${extraction.people
        .map((p) => `${p.name} (${p.role}${p.mention === 'alleged' ? ', alleged' : ''})`)
        .join('; ')}`
    );
  }
  if (extraction.matters.length) {
    lines.push(
      `Matters: ${extraction.matters
        .map((m) => `${m.suitNumber || m.reference}${m.court ? ` — ${m.court}` : ''}`)
        .join('; ')}`
    );
  }
  if (extraction.dates.length) {
    lines.push(
      `Dates: ${extraction.dates.map((d) => `${d.raw} (${d.kind})`).join('; ')}`
    );
  }
  if (extraction.events.length) {
    lines.push(
      `Events: ${extraction.events.map((e) => `${e.description}${e.alleged ? ' [alleged]' : ''}`).join('; ')}`
    );
  }
  if (extraction.facts.length) {
    lines.push(`Established facts: ${extraction.facts.map((f) => f.text).join('; ')}`);
  }
  if (extraction.allegations.length) {
    lines.push(`Allegations (NOT established): ${extraction.allegations.map((a) => a.text).join('; ')}`);
  }
  if (extraction.legalIssues.length) {
    lines.push(`Legal issues: ${extraction.legalIssues.join('; ')}`);
  }
  if (extraction.requestedActions.length) {
    lines.push(`Requested actions: ${extraction.requestedActions.map((a) => a.action).join('; ')}`);
  }
  if (extraction.evidence.length) {
    lines.push(
      `Evidence: ${extraction.evidence.map((e) => `${e.description} (${e.status})`).join('; ')}`
    );
  }
  if (extraction.nextSteps.length) {
    lines.push(`Next steps: ${extraction.nextSteps.join('; ')}`);
  }
  if (extraction.missingInformation.length) {
    lines.push(`Missing information: ${extraction.missingInformation.join('; ')}`);
  }
  if (extraction.uncertainties.length) {
    lines.push(`Uncertainties: ${extraction.uncertainties.join('; ')}`);
  }
  return lines.join('\n');
}
