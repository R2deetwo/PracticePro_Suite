import { AppState, User, HistoryEntry } from '../types';
import { ALOA_PRECISION_PROTOCOL } from '../constants/aloaPrompts';
import { directGemini, directGeminiKeyProbe } from '../services/aiTransport';
import { convexUrlFromEnv } from './convexEnv';


/**
 * Utility functions for AI configuration and key management.
 *
 * B2 SHIP-BLOCKER FIX: The Gemini API key is NO LONGER stored in localStorage.
 * Previously: localStorage.getItem('practicepro_custom_gemini_key')
 * — any XSS could exfiltrate the key and bill the firm.
 * Now: the key is held in a module-level variable (in-memory only) that is
 * set by AuthContext when the user logs in and cleared on logout. The key
 * never touches localStorage, never appears in network payloads, and is
 * lost on page refresh (which is acceptable — AuthContext re-fetches it
 * from the server on every login via getUserApiKey).
 */
const STORAGE_KEY_API_KEY = 'practicepro_custom_gemini_key';

// Module-level in-memory API key (set by AuthContext, read by getGeminiApiKey)
let inMemoryApiKey: string | null = null;
// WHO set the in-memory key last, and when. The AuthContext hydration query
// re-emits on Convex cache transitions; right after a Settings save the
// server value can lag a beat and RE-EMIT THE PREVIOUS key — without source
// tracking, that stale emission silently overwrote the freshly-saved key and
// chat kept using the OLD key ("Settings says Key active, chat says API Key
// Required"). The guard lives here so the memory cannot be downgraded by a
// late server emission within the settle window.
let inMemoryKeyMeta: { source: 'hydration' | 'settings' | 'clear'; at: number } | null = null;

/** How long a fresh Settings save may not be downgraded by a stale server emission. */
export const IN_MEMORY_KEY_SETTLE_MS = 10_000;

/**
 * Set the in-memory API key. Called by AuthContext (hydration) and by the
 * AI Settings save/clear flows. `source` records who spoke last so a stale
 * server emission can never silently override a newer explicit save.
 * Do NOT call this from anywhere else.
 */
export const setInMemoryApiKey = (key: string | null, source: 'hydration' | 'settings' | 'clear' = 'hydration'): void => {
    inMemoryApiKey = key;
    inMemoryKeyMeta = { source, at: Date.now() };
};

/**
 * True when the in-memory key was explicitly saved (Settings) or cleared
 * within `windowMs` — i.e. a hydration emission that DIFFERS from it is
 * stale and must not overwrite it. The server query re-emits the saved
 * value when the mutation lands; the window only has to cover the lag.
 */
export const inMemoryKeyRecentlyExplicit = (windowMs: number = IN_MEMORY_KEY_SETTLE_MS): boolean => {
    if (!inMemoryKeyMeta) return false;
    if (inMemoryKeyMeta.source === 'hydration') return false;
    return (Date.now() - inMemoryKeyMeta.at) < windowMs;
};

/** Read the current in-memory key WITHOUT mutating anything (guard checks
 *  and diagnostics only — request paths use getGeminiApiKey()). */
export const peekInMemoryApiKey = (): string | null => inMemoryApiKey;

export const AI_CONFIG = {
    gemini: {
        // 2026-10-06 model refresh (A0 quick wins):
        // - gemini-1.5-flash is RETIRED by Google and now fails with 404 —
        //   every remaining reference was removed (note-taker cleanup,
        //   transcription chain, jurisdiction agent, dead DraftingAgent).
        // - defaultModel bumped 2.0-flash → 2.5-flash: the 'auto' tier for
        //   ALOA/ARIA chat, generic streamGemini calls, transcription and
        //   ComposeModal drafts. 2.5 Flash reasons before answering, which
        //   measurably improves Nigerian legal drafting quality.
        // - Embedding model is PINNED: text-embedding-004 produces 768-dim
        //   vectors matching everything already stored in the firm index.
        //   Switching to gemini-embedding-001 (3072-dim) would silently
        //   orphan every existing embedding — do not change without a
        //   re-index migration.
        defaultModel: 'gemini-2.5-flash',
        // 2026-10-19 (R31): Google retired 2.5-pro for new accounts (the API
        // returns "no longer available to new users — update to use
        // models/gemini-3.1-pro-preview"). Pro/Research migrated to
        // 3.1-pro-preview at the time.
        // 2026-11-18 (live probe with the production free-tier key):
        // gemini-3.1-pro-preview is NOT available on the free tier — every
        // call returns 429 "exceeded your current quota", so the Pro and
        // Research tiers were silently degrading to flash for all free-key
        // users. gemini-4-hydrogen (4th-gen frontier, free tier, long-decode
        // generation) IS available and answered correctly in the same probe.
        // Pro/Research and the pro-first drafting entry migrate to it; the
        // flash chain is untouched. If 4-hydrogen is ever unavailable on an
        // account, the ladders degrade to flash as before.
        proModel: 'gemini-4-hydrogen',
        flashModel: 'gemini-2.5-flash',
        researchModel: 'gemini-4-hydrogen', // Same tier as Pro but with different system prompt + thinking budget
        // 2026-09-23 ALOA audit: reordered — try the modern flash tier first,
        // the lite tier next, and only fall back to 2.5-pro (slowest, most
        // expensive) as the last resort. The old order tried pro BEFORE
        // flash-latest, so a transient flash failure could land every user
        // on a 2.5-pro latency profile.
        // 2026-10-06: 2.0-flash inserted before lite — if a key/region
        // cannot serve 2.5 yet, 2.0-flash (still fully supported) is the
        // most compatible wide fallback.
        // 2026-10-19 (R32, live probe with the fresh demo key): the 2.0 era
        // is OVER — gemini-2.0-flash and 2.0-flash-lite now return 404
        // "no longer available" for new keys (Google points at
        // gemini-3.8-flash). Both are retired from every ladder; 3.8-flash
        // takes the wide-fallback slot. 2.5-pro / 3-pro-preview are also
        // retired and must not reappear.
        // 2026-11-18 (live probe, production free-tier key): gemini-flash-latest
        // and gemini-3.8-flash both return 503 "high demand" consistently on
        // the free tier — every ladder entry pointing at them was a dead hop.
        // Working free-tier models measured today: 2.5-flash, 3.5-flash-lite,
        // 3.1-flash-lite, 3-flash-preview, 4-hydrogen. The ladders now only
        // contain models the free tier can actually serve, ending at the
        // frontier (4-hydrogen) as the last resort.
        fallbackPlan: [
            'gemini-2.5-flash',
            'gemini-3.5-flash-lite',
            'gemini-3-flash-preview',
            'gemini-4-hydrogen'
        ],
        // 2026-10-16 (R27, owner direction: "take another look at DraftPro in
        // the light of improved models... strengthen the product so that it
        // has a solid tool"): long-form LEGAL DRAFTING (DraftPro/ALOA document
        // generation) now runs PRO-FIRST — 2.5-pro's deeper reasoning and
        // 32k output budget are the right tier for full documents with
        // captions, prayers and attestation blocks; the flash chain remains
        // as fallback so a pro outage degrades gracefully, never blocks.
        draftingPlan: [
            'gemini-4-hydrogen',
            'gemini-2.5-flash',
            'gemini-3.5-flash-lite',
            'gemini-3-flash-preview'
        ]
    },
    embeddingModel: 'text-embedding-004'
};

/** ─── API key health (R32) ──────────────────────────────────────────────────
 * The owner asked: "is there a way for ordinary users to know if their key
 * has expired?" — yes, now there is. A REAL probe against Google (the
 * models.list endpoint — free, consumes zero generation tokens) that
 * classifies the key's state in plain language, surfaced in AI Settings
 * and in the chat's authentication-error card.
 */
export type ApiKeyHealth =
    | { status: 'valid'; checkedAt: number; note?: string }
    | { status: 'invalid'; checkedAt: number; note?: string }   // expired / revoked / malformed
    | { status: 'quota'; checkedAt: number; note?: string }     // authenticates, but quota exhausted
    | { status: 'region'; checkedAt: number; note?: string }    // authenticates, region-restricted on this network
    | { status: 'network'; checkedAt: number; note?: string };  // could not reach Google

let cachedKeyHealth: { keyMaterial: string; health: ApiKeyHealth } | null = null;

/**
 * Probe a Gemini API key's real health with ONE free call
 * (GET /v1beta/models?pageSize=1 — no generation tokens are consumed).
 * Results are cached per key material so opening Settings or the chat
 * error card does not spam the probe.
 */
export const checkGeminiKeyHealth = async (
    apiKey: string | undefined | null,
    opts: { force?: boolean } = {}
): Promise<ApiKeyHealth> => {
    const now = Date.now();
    if (!apiKey || apiKey.trim().length < 20) {
        return { status: 'invalid', checkedAt: now, note: 'No API key is set on this account yet.' };
    }
    const material = apiKey.trim();
    if (!opts.force && cachedKeyHealth && cachedKeyHealth.keyMaterial === material) {
        return cachedKeyHealth.health;
    }
    try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 12_000);
        const res = await directGeminiKeyProbe(material, controller.signal);
        clearTimeout(timer);
        if (res.ok) {
            const health: ApiKeyHealth = { status: 'valid', checkedAt: now, note: 'Key is active and accepted by Google.' };
            cachedKeyHealth = { keyMaterial: material, health };
            return health;
        }
        const bodyText = await res.text().catch(() => '');
        const msg = bodyText.toLowerCase();
        if (res.status === 400 && (msg.includes('api key not valid') || msg.includes('api_key_invalid'))) {
            const health: ApiKeyHealth = { status: 'invalid', checkedAt: now, note: 'Google rejected this key — it has expired, been revoked, or was pasted incorrectly.' };
            cachedKeyHealth = { keyMaterial: material, health };
            return health;
        }
        if (res.status === 403 && msg.includes('location is not supported')) {
            const health: ApiKeyHealth = { status: 'region', checkedAt: now, note: 'The key is valid, but the Gemini API is not available from this network location (common on some Nigerian ISPs and VPNs).' };
            cachedKeyHealth = { keyMaterial: material, health };
            return health;
        }
        if (res.status === 429 || msg.includes('quota') || msg.includes('resource_exhausted')) {
            const health: ApiKeyHealth = { status: 'quota', checkedAt: now, note: 'The key is valid but its quota is exhausted — the free tier resets daily, or billing needs to be enabled on the Google account.' };
            cachedKeyHealth = { keyMaterial: material, health };
            return health;
        }
        if (res.status === 403) {
            const health: ApiKeyHealth = { status: 'invalid', checkedAt: now, note: 'Google denied access for this key (403). It may have been revoked or restricted.' };
            cachedKeyHealth = { keyMaterial: material, health };
            return health;
        }
        const health: ApiKeyHealth = { status: 'network', checkedAt: now, note: `Unexpected response from Google (HTTP ${res.status}).` };
        cachedKeyHealth = { keyMaterial: material, health };
        return health;
    } catch (e: any) {
        return {
            status: 'network',
            checkedAt: now,
            note: e?.name === 'AbortError'
                ? 'The health check timed out reaching Google.'
                : 'Could not reach Google to verify the key (network or firewall).',
        };
    }
};

/** Human-readable one-liner for a health state (used by Settings + chat). */
export const apiKeyHealthLabel = (h: ApiKeyHealth): string => {
    switch (h.status) {
        case 'valid': return 'Key active';
        case 'invalid': return 'Key expired or invalid';
        case 'quota': return 'Quota exhausted';
        case 'region': return 'Region-restricted';
        default: return 'Could not verify';
    }
};

/**
 * Simple wrapper for Gemini AI calls.
 * Technically this project seems to prefer direct the standard model.generateContent 
 * but for this helper we'll make it asynchronous.
 */
export const streamGemini = async (
    prompt: string,
    options: {
        model?: string;
        apiKeyOverride?: string;
        appState?: AppState; // Added for RAG
        currentUser?: User; // Added for RAG
        currentHistoryEntry?: HistoryEntry; // Added for RAG
        localFiles?: any[]; // Added for RAG
        isFirmSearchEnabled?: boolean; // Added for RAG
    } = {}
): Promise<string> => {
    const apiKey = options.apiKeyOverride || getGeminiApiKey();
    if (!apiKey) throw new Error("API Key missing. Get a free key at https://aistudio.google.com/app/apikey and paste it in Settings → AI Settings → API Key Configuration");

    const getSystemInstruction = (
        appState: AppState,
        currentUser: User,
        currentHistoryEntry: HistoryEntry,
        localFiles?: any[],
        isFirmSearchEnabled?: boolean
    ): string => {
        let localDocsPrompt = "";
        if (localFiles && localFiles.length > 0) {
            localDocsPrompt = `
            **SECURE LOCAL DOCUMENTS ACCESSED:**
            The user has securely granted access to the following local files/folders. You can answer questions about them based on their names.
            ${localFiles?.map(f => `- ${f.name} (${f.kind})`).join('\n') || ''}
            `;
        }

        let firmRAGPrompt = "";
        if (isFirmSearchEnabled && appState?.documents) {
            const indexedDocs = appState.documents
                .filter(d => d.firmId && d.firmId !== 'local')
                .slice(0, 50);

            const docContext = indexedDocs.map(d => `- [Doc: ${d.title || 'Untitled'}] Status: ${d.litigationStatus || 'N/A'}, Category: ${d.categoryId || 'General'}`).join('\n');

            firmRAGPrompt = `
            **FIRM SEARCH ENABLED (RAG MODE):**
            Your firm's indexed documents are available for context. Answer questions specifically about these documents if requested.
            AVAILABLE DOCUMENTS:
            ${docContext}
            `;
        }

        return `
        ${ALOA_PRECISION_PROTOCOL}
        ${firmRAGPrompt}
        ${localDocsPrompt}
        `;
    };

    let systemInstruction = '';
    if (options.appState && options.currentUser && options.currentHistoryEntry) {
        systemInstruction = getSystemInstruction(
            options.appState,
            options.currentUser,
            options.currentHistoryEntry,
            options.localFiles,
            options.isFirmSearchEnabled
        );
    }

    const modelsToTry = [
        options.model || AI_CONFIG.gemini.defaultModel,
        ...AI_CONFIG.gemini.fallbackPlan
    ].filter((m, i, arr) => arr.indexOf(m) === i); // deduplicate

    let lastError: any = null;

    for (const modelName of modelsToTry) {
        // Per-attempt AbortController with a 90s timeout. Gemini
        // occasionally hangs mid-request (network blip, backend stall);
        // without a deadline the loop would never advance to the next
        // fallback model. 90s is generous for a single 8k-token generation
        // while still bounding total wall time across the fallback plan.
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 90_000);
        try {
            const modelTag = modelName.includes('models/') ? modelName : `models/${modelName}`;

            const response = await directGemini(apiKey, modelTag, 'generateContent', {
                    contents: [{ role: 'user', parts: [{ text: prompt }] }],
                    systemInstruction: systemInstruction ? { parts: [{ text: systemInstruction }] } : undefined,
                    generationConfig: { temperature: 0.4, maxOutputTokens: 8192 },
                    safetySettings: [
                        { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
                        { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
                        { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
                        { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' }
                    ]
                }, controller.signal);

            if (!response.ok) {
                const errData = await response.json().catch(() => ({}));
                throw new Error(`API ${response.status}: ${errData?.error?.message || response.statusText}`);
            }

            const data = await response.json();
            const responseText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
            if (responseText) return responseText;
        } catch (e: any) {
            lastError = e;
            if (e?.name === 'AbortError') {
                // Timeout on this model — log and fall through to the next
                // model in the fallback plan rather than treating the abort
                // as a hard failure of the whole call.
                console.warn(`[AI] Model ${modelName} timed out after 90s; trying next fallback.`);
            } else {
                console.warn(`[AI] Model ${modelName} failed:`, e.message);
                if (e.message?.includes('API key not valid')) {
                    clearTimeout(timeoutId);
                    throw e;
                }
            }
        } finally {
            clearTimeout(timeoutId);
        }
    }

    throw lastError || new Error('All AI models failed to respond.');

};

/**
 * Multipart Gemini call — supports inline PDF/image data alongside text.
 * Parts format: [{ text: string } | { inlineData: { mimeType, data } }]
 */
export const streamGeminiMultipart = async (
    parts: any[],
    options: { model?: string; apiKeyOverride?: string } = {}
): Promise<string> => {
    const apiKey = options.apiKeyOverride || getGeminiApiKey();
    if (!apiKey) throw new Error("API Key missing. Get a free key at https://aistudio.google.com/app/apikey and paste it in Settings → AI Settings → API Key Configuration");

    // 2026-09-23 ALOA audit: multipart (document/image analysis) previously
    // had NO timeout and NO fallback — a single hung request stalled document
    // analysis forever, unlike streamGemini which retries across models.
    const modelsToTry = [
        options.model || AI_CONFIG.gemini.defaultModel,
        ...AI_CONFIG.gemini.fallbackPlan.filter(m => m !== (options.model || AI_CONFIG.gemini.defaultModel))
    ];
    let lastError: any = null;

    for (const modelName of modelsToTry.slice(0, 2)) { // bounded: 2 attempts for multipart
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 90_000);
        try {
            const modelTag = modelName.includes('models/') ? modelName : `models/${modelName}`;

            const response = await directGemini(apiKey, modelTag, 'generateContent', {
                    contents: [{ role: 'user', parts }],
                    generationConfig: { temperature: 0.4, maxOutputTokens: 8192 }
                }, controller.signal);

            if (!response.ok) {
                const errData = await response.json().catch(() => ({}));
                throw new Error(`Gemini Multipart Error (${modelName}): ${errData?.error?.message || response.statusText}`);
            }

            const data = await response.json();
            return data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
        } catch (e: any) {
            lastError = e;
            console.warn(`[AI Multipart] Model ${modelName} failed:`, e.message);
        } finally {
            clearTimeout(timeoutId);
        }
    }
    throw lastError || new Error('Gemini multipart request failed.');
};

/**
 * Retrieves the Gemini API Key to use for requests.
 * Priority:
 * 1. In-memory key (set by AuthContext from server — B2 fix, never in localStorage).
 * 2. Legacy localStorage key (backward compat during migration — will be removed).
 * 3. System/Firm key from environment variables.
 * @returns The API key string or undefined if neither exists.
 */
export const getGeminiApiKey = (): string | undefined => {
    // B2 FIX: prefer in-memory key (never persisted to localStorage)
    if (inMemoryApiKey) return inMemoryApiKey;

    // LEGACY FALLBACK: localStorage key (deprecated — will be removed once
    // all users have logged in at least once after this deploy, which
    // populates the in-memory key via AuthContext's getUserApiKey query)
    const customKey = getCustomApiKey();
    if (customKey) return customKey;

    const envKey = import.meta.env.VITE_GEMINI_API_KEY as string;
    if (envKey) return envKey;

    // Removed hardcoded master key for security.
    return undefined;
};

/**
 * Retrieves the stored custom API key (if any) directly from localStorage.
 * LEGACY: kept for backward compatibility during the B2 migration. New code
 * should use getGeminiApiKey() which prefers the in-memory key.
 */
export const getCustomApiKey = (): string | null => {
    try {
        return localStorage.getItem(STORAGE_KEY_API_KEY);
    } catch (e) {
        return null;
    }
}

/**
 * Removes hidden characters, non-ASCII characters, and whitespace.
 * Prevents "Failed to execute 'append' on 'Headers'" errors.
 */
const sanitizeApiKey = (key: string): string => {
    return key.replace(/[^ -~]/g, '').trim();
};

/**
 * Sets the user's custom API key in local storage.
 * @param key The API key string. Pass null to remove.
 */
export const setCustomApiKey = (key: string | null) => {
    try {
        if (key) {
            localStorage.setItem(STORAGE_KEY_API_KEY, sanitizeApiKey(key));
        } else {
            localStorage.removeItem(STORAGE_KEY_API_KEY);
        }
    } catch (e) {
        console.error("Failed to save custom API key", e);
    }
};

export const getAIProvider = (): 'gemini' => 'gemini';

/**
 * Strips Personal Identifiable Information (PII) from text.
 * Specifically targets Nigerian formats like NIN (11 digits),
 * BVN (11 digits), Phone Numbers (+234), and Emails.
 *
 * Returns both the sanitized text AND a report of what was stripped,
 * so the UI can show the user exactly what PII was detected and removed
 * before their data is sent to Google's AI.
 */
export interface PIIStripResult {
    sanitized: string;
    found: { type: string; original: string; replacement: string }[];
    totalStripped: number;
}

export const stripPII = (text: string): string => {
    return stripPIIWithReport(text).sanitized;
};

export const stripPIIWithReport = (text: string): PIIStripResult => {
    let sanitized = text;
    const found: { type: string; original: string; replacement: string }[] = [];

    // Email
    sanitized = sanitized.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, (match) => {
        found.push({ type: 'Email', original: match, replacement: '[EMAIL_REDACTED]' });
        return '[EMAIL_REDACTED]';
    });

    // Nigerian Phone Numbers (+234, 080, 081, 090, 070 followed by 8 digits)
    sanitized = sanitized.replace(/(?:\+234|0)[789][01]\d{8}/g, (match) => {
        found.push({ type: 'Phone', original: match, replacement: '[PHONE_REDACTED]' });
        return '[PHONE_REDACTED]';
    });

    // BVN / NIN (11 digits)
    sanitized = sanitized.replace(/\b\d{11}\b/g, (match) => {
        found.push({ type: 'NIN/BVN', original: match, replacement: '[ID_REDACTED]' });
        return '[ID_REDACTED]';
    });

    // Credit Cards
    sanitized = sanitized.replace(/\b(?:\d{4}[ -]?){3}\d{4}\b/g, (match) => {
        found.push({ type: 'Card', original: match, replacement: '[CARD_REDACTED]' });
        return '[CARD_REDACTED]';
    });

    // Nigerian bank account numbers (10 digits)
    sanitized = sanitized.replace(/\b\d{10}\b/g, (match) => {
        // Only flag if it looks like a bank account (not a date or reference number)
        // We check context — if preceded by "account", "acct", "bank", "no."
        const before = sanitized.substring(Math.max(0, sanitized.indexOf(match) - 30), sanitized.indexOf(match)).toLowerCase();
        if (before.includes('account') || before.includes('acct') || before.includes('bank') || before.includes('no.')) {
            found.push({ type: 'Bank Account', original: match, replacement: '[ACCOUNT_REDACTED]' });
            return '[ACCOUNT_REDACTED]';
        }
        return match;
    });

    return { sanitized, found, totalStripped: found.length };
};

// ─── V1-D (AI privacy truth) ────────────────────────────────────────────────
// The scan's `found` list carries the ORIGINAL values in memory (the scan
// needs them to build the replacement). Nothing that persists — chat message
// rows, ALDIA analysis reports, audit previews — may store those originals.
// Every persistence/display call site converts the report through this
// helper FIRST: the originals are dropped, and only a display mask
// (first 2 + •••• + last 2) is kept.
export interface PersistablePiiFoundItem {
    type: string;
    masked: string;
    replacement: string;
}

export interface PersistablePiiReport {
    found: PersistablePiiFoundItem[];
    totalStripped: number;
}

export const maskPIIValueForDisplay = (val: string): string => {
    if (val.length <= 4) return '****';
    return val.substring(0, 2) + '••••' + val.substring(val.length - 2);
};

export const toPersistablePiiReport = (report: {
    found: { type: string; original: string; replacement: string }[];
    totalStripped: number;
}): PersistablePiiReport => ({
    found: report.found.map(f => ({
        type: f.type,
        masked: maskPIIValueForDisplay(f.original),
        replacement: f.replacement,
    })),
    totalStripped: report.totalStripped,
});

/**
 * Generates an embedding for a given text using the Gemini Embedding API.
 *
 * S2/R1: key routing — the user's OWN key (in-memory, BYO) makes a direct
 * header-based call; with NO local key (e.g. a founder relying on the
 * firm's server-stored key), the call routes through the authenticated
 * `ai.embedContent` platform action, which resolves the firm/env key
 * server-side. Either way no API key ever appears in a URL, and the
 * Legal Index builder works with zero client-side key material.
 */
export const generateEmbedding = async (text: string): Promise<number[]> => {
    const apiKey = getGeminiApiKey();
    // No local key → server-side embedding (firm key → env key, resolved
    // after session auth). No API key ever touches this client.
    if (!apiKey) return generateEmbeddingViaServer(text);

    // 30s timeout. Embedding requests are tiny (single text → vector) and
    // should return in well under a second; if we hit 30s the backend is
    // stalled and the caller (indexer/Brain) needs to fail fast rather
    // than block the whole ingestion pipeline indefinitely.
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30_000);

    try {
        const response: Response = await directGemini(apiKey, `models/${AI_CONFIG.embeddingModel}`, 'embedContent', {
            model: AI_CONFIG.embeddingModel,
            content: { parts: [{ text }] },
        }, controller.signal);

        if (!response.ok) {
            const errorArr = await response.json();
            throw new Error(`Embedding failed: ${errorArr.error?.message || response.statusText}`);
        }

        const json = await response.json();
        return json.embedding.values;
    } catch (e: any) {
        if (e?.name === 'AbortError') {
            throw new Error('Embedding request timed out (30s).');
        }
        throw e;
    } finally {
        clearTimeout(timeoutId);
    }
};

/** Server-side embedding via the authenticated `ai.embedContent` action (S2/R1).
 *
 * RELIABILITY FIX (2026-12-27, "stuck at Checking rules & forms" round):
 * this await used to be UNBOUNDED — `ConvexHttpClient.action` returns a
 * promise that never settles when the WebSocket session is dead or
 * reconnecting (exactly what a deployment migration or a stale cached
 * bundle produces). Every retrieval that called it then froze mid-turn
 * with the status label stuck on the retrieval stage. The call is now
 * raced against a hard 20 s budget — embeddings are tiny and must fail
 * fast (the caller discloses 'unavailable' and the turn continues). */
const EMBEDDING_SERVER_TIMEOUT_MS = 20_000;

const generateEmbeddingViaServer = async (text: string): Promise<number[]> => {
    const { ConvexHttpClient } = await import('convex/browser');
    const { api } = await import('../../convex/_generated/api');
    const { readSessionBearer } = await import('../services/aiTransport');
    const CONVEX_URL = convexUrlFromEnv();
    const client = new ConvexHttpClient(CONVEX_URL);
    const result: any = await Promise.race([
        client.action(api.ai.embedContent, {
            text,
            model: AI_CONFIG.embeddingModel,
            sessionToken: readSessionBearer(),
        }),
        new Promise<never>((_, reject) => setTimeout(
            () => reject(new Error(`Embedding request timed out (${EMBEDDING_SERVER_TIMEOUT_MS / 1000}s) — the AI backend did not respond.`)),
            EMBEDDING_SERVER_TIMEOUT_MS,
        )),
    ]);
    if (!result?.embedding?.length) {
        throw new Error('Embedding returned no vector.');
    }
    return result.embedding as number[];
};