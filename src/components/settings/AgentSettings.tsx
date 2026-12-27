
import React, { useState, useEffect } from 'react';
import { FirmDetails, User, UserRole } from '../../types';
import { useConvex, useMutation, useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { ShieldCheckIcon, DocumentIcon, ZapIcon, LockClosedIcon, TrashIcon, EyeIcon, EyeOffIcon, BrainIcon, SearchIcon, ScalesIcon } from '../../constants';
import { useUI } from '../../contexts/UIContext';
import { useAuth } from '../../contexts/AuthContext';
import { setCustomApiKey, getCustomApiKey, setInMemoryApiKey, apiKeyHealthLabel, checkGeminiKeyHealth, type ApiKeyHealth } from '../../utils/aiUtils';
import { Button, Input } from '../../components/ui';
import { resolveProvider, checkProviderKeyHealth } from '../../services/aiProvider';
import { getAssistantName } from '../../utils/assistantIdentity';
import { useProduct } from '../../contexts/ProductContext';

const SettingsCard: React.FC<{ title: string; children: React.ReactNode; id?: string, className?: string }> = ({ title, children, id, className }) => (
    <div id={id} className={`relative overflow-hidden bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-lg shadow-md p-5 ${className || ''}`}>
        <div className="relative z-10">
            <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-3">{title}</h3>
            {children}
        </div>
    </div>
);

interface AgentSettingsProps {
    firmDetails: FirmDetails;
    onUpdateFirmDetails: (details: FirmDetails) => void;
    currentUser: User;
    /** The Settings Simple/Advanced mode (owner spec 2026-13-12). SIMPLE
     *  (default, advanced=false): the essential everyday controls only —
     *  the personal API key (with its save/health/clear actions and the
     *  free-key link) and, for admins, the firm-wide enable/disable +
     *  fallback key. The noisy/granular low-level surface (the provider
     *  switch with base URL + model ladders, the memory index, the legal
     *  corpus tools, the agents registry) is hidden until Advanced. */
    advanced?: boolean;
}

// ─── SEED BRAIN BUTTON ──────────────────────────────────────────────────────
// Triggers one-time full indexing of all existing firm docs and notes.
// Uses the user's Gemini API key from localStorage — no server-side key needed.
const SeedBrainButton: React.FC<{
    firmId: string;
    scope: 'legal' | 'property';
    addToast: (msg: string, opts?: any) => void;
    convex: any;
}> = ({ firmId, scope, addToast, convex }) => {
    const { bearerToken } = useAuth();
    // Round 8: identity for the server-side caller verification on seedFirm.
    const { currentUser } = useAuth() as any;
    const [status, setStatus] = React.useState<'idle' | 'running' | 'done' | 'error'>('idle');
    const [progress, setProgress] = React.useState<{ done: number; total: number } | null>(null);

    const handleSeed = async () => {
        setStatus('running');
        setProgress(null);
        try {
            const { brain } = await import('../../services/brainService');

            const result = await brain.seedFirm({
                firmId,
                scope,
                convexQuery: (name: any, args: any) => convex.query(name, args),
                convexMutation: (name: any, args: any) => convex.mutation(name, args),
                onProgress: (done, total) => setProgress({ done, total }),
                userId: currentUser?.id,
                userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) || undefined
            });

            addToast(`Indexing complete: ${result.indexed} items stored.`, { type: 'success' });
            setStatus('done');
        } catch (e: any) {
            console.error('[Brain] Seed failed:', e);
            addToast('Brain seed failed: ' + e.message, { type: 'error' });
            setStatus('error');
        }
    };

    return (
        <div className="flex flex-col gap-2">
            <button
                onClick={handleSeed}
                disabled={status === 'running'}
                className={`w-full sm:w-auto px-4 py-2 rounded-lg font-semibold text-sm transition-colors shadow-sm ${status === 'idle' ? 'bg-indigo-600 hover:bg-indigo-700 text-white' :
                    status === 'running' ? 'bg-indigo-400 text-white cursor-wait' :
                        status === 'done' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400' :
                            'bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400'
                    }`}
            >
                {status === 'idle' && 'Seed Brain from Existing Data'}
                {status === 'running' && 'Preparing…'}
                {status === 'done' && 'Indexing Scheduled'}
                {status === 'error' && 'Failed — Retry?'}
            </button>
            {status === 'done' && (
                <p className="text-xs text-emerald-600 dark:text-emerald-400">
                    New documents and notes will be automatically indexed going forward.
                </p>
            )}
            {progress && (
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                    Indexed {progress.done} / {progress.total} chunks…
                </p>
            )}
        </div>
    );
};

// Compact agent row — replaces the old toggle cards.
const AgentRow: React.FC<{ icon: React.ReactNode; name: string; desc: string; trigger: string }> = ({ icon, name, desc, trigger }) => (
    <div className="flex items-center gap-2.5 p-2.5 rounded-lg bg-slate-50/60 dark:bg-zinc-800/40 border border-slate-100 dark:border-zinc-700/40">
        <div className="p-1.5 rounded-md bg-primary-50 text-primary-600 dark:bg-primary-900/30 dark:text-primary-400 flex-shrink-0">
            {icon}
        </div>
        <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900 dark:text-white text-xs">{name}</span>
                <span className="text-3xs font-mono text-slate-400 dark:text-zinc-500 bg-slate-100 dark:bg-zinc-900/60 px-1.5 py-0.5 rounded-full uppercase tracking-wider flex-shrink-0">{trigger}</span>
            </div>
            <p className="text-2xs text-slate-500 dark:text-zinc-400 leading-snug mt-0.5">{desc}</p>
        </div>
    </div>
);

// ─── BUILD LEGAL INDEX BUTTON (Task 51 — Rules & Forms engine) ────────────
// One-time (per corpus update) indexing of the shared Nigerian legal
// knowledge base: provisions of rules of court, statutes and court/registry
// forms. Same client-side embedding pattern as SeedBrainButton — the user's
// Gemini key embeds, Convex stores. When the founder publishes new corpus
// content (seedLegalKnowledge), pending rows show up here for re-indexing.
const BuildLegalIndexButton: React.FC<{
    addToast: (msg: string, opts?: any) => void;
    convex: any;
}> = ({ addToast, convex }) => {
    const { bearerToken } = useAuth();
    const { currentUser } = useAuth() as any;
    const [status, setStatus] = React.useState<'idle' | 'running' | 'done' | 'error'>('idle');
    const [progress, setProgress] = React.useState<{ done: number; total: number } | null>(null);

    const indexStatus = useQuery(api.legalKnowledge.getIndexStatus, {}) as { pendingProvisions: number; pendingForms: number; totalProvisions: number; totalForms: number; hasCorpus: boolean; ready: boolean } | undefined;
    const pending = (indexStatus?.pendingProvisions ?? 0) + (indexStatus?.pendingForms ?? 0);
    const corpusRows = (indexStatus?.totalProvisions ?? 0) + (indexStatus?.totalForms ?? 0);

    const handleBuild = async () => {
        setStatus('running');
        setProgress({ done: 0, total: pending });
        try {
            const { generateEmbedding } = await import('../../utils/aiUtils');
            let done = 0;
            let total = pending;
            // Batch loop: fetch pending rows, embed, write back, repeat until
            // the corpus is fully indexed (guards against mid-run publishes).
            for (let round = 0; round < 50; round++) {
                const batch: any = await convex.query(api.legalKnowledge.getPendingLegalIndex, {
                    sessionToken: (bearerToken ?? undefined) || undefined,
                    userEmail: currentUser?.email,
                    limit: 100,
                });
                const rows = [...batch.provisions, ...batch.forms];
                if (rows.length === 0) break;
                total = Math.max(total, done + rows.length);
                const payload: { table: 'instrument_provisions' | 'court_forms'; id: string; embedding: number[] }[] = [];
                for (const row of rows) {
                    try {
                        const embedding = await generateEmbedding(row.text);
                        payload.push({ table: row.table, id: row._id, embedding });
                    } catch { /* skip row, retried next round */ }
                    done++;
                    setProgress({ done, total });
                }
                if (payload.length > 0) {
                    await convex.mutation(api.legalKnowledge.writeLegalEmbeddings, {
                        sessionToken: (bearerToken ?? undefined) || undefined,
                        userEmail: currentUser?.email,
                        rows: payload,
                    });
                }
            }
            addToast(`Legal index built: ${done} provisions & forms embedded.`, { type: 'success' });
            setStatus('done');
        } catch (e: any) {
            console.error('[LegalIndex] Build failed:', e);
            addToast('Legal index build failed: ' + e.message, { type: 'error' });
            setStatus('error');
        }
    };

    return (
        <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-zinc-400">
                <ScalesIcon className="w-3.5 h-3.5" />
                {indexStatus === undefined ? 'Checking index…' : !indexStatus.hasCorpus
                    ? 'No legal corpus published yet — a founder must publish the corpus first (Publish Legal Corpus above).'
                    : indexStatus.ready
                        ? `Index current — all ${corpusRows} provisions & forms embedded.`
                        : `${pending} of ${corpusRows} corpus entr${pending === 1 ? 'y' : 'ies'} awaiting indexing.`}
            </div>
            <button
                onClick={handleBuild}
                disabled={status === 'running' || pending === 0}
                className={`w-full sm:w-auto px-4 py-2 rounded-lg font-semibold text-sm transition-colors shadow-sm ${status === 'idle' || status === 'error' ? 'bg-indigo-600 hover:bg-indigo-700 text-white' :
                    status === 'running' ? 'bg-indigo-400 text-white cursor-wait' : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400'}`}
            >
                {status === 'running'
                    ? `Indexing… ${progress ? `${progress.done}/${progress.total}` : ''}`
                    : status === 'done' ? 'Legal Index Built ✓'
                        : pending === 0 ? (indexStatus && !indexStatus.hasCorpus ? 'Awaiting Corpus Publish' : 'Legal Index Current')
                            : 'Build Legal Index (Rules & Forms)'}
            </button>
        </div>
    );
};

// ─── PUBLISH LEGAL CORPUS BUTTON (founder-only) ──────────────────────────
// Publishes/refreshes the curated corpus (institutions, instruments,
// provisions, forms) into the shared Convex knowledge tables. Idempotent:
// re-running refreshes bibliographic fields but never clobbers founder
// verifications or existing embeddings. After publishing, "Build Legal
// Index" embeds whatever is new.
const PublishLegalCorpusButton: React.FC<{
    addToast: (msg: string, opts?: any) => void;
    convex: any;
}> = ({ addToast, convex }) => {
    const { bearerToken } = useAuth();
    const [status, setStatus] = React.useState<'idle' | 'running' | 'done' | 'error'>('idle');

    const handlePublish = async () => {
        setStatus('running');
        try {
            const result: any = await convex.mutation(api.seedLegalKnowledge.seedAll, {
                sessionToken: (bearerToken ?? undefined) || undefined,
            });
            addToast(result?.message || 'Legal corpus published.', { type: 'success' });
            setStatus('done');
        } catch (e: any) {
            console.error('[LegalCorpus] Publish failed:', e);
            addToast('Corpus publish failed: ' + e.message, { type: 'error' });
            setStatus('error');
        }
    };

    return (
        <button
            onClick={handlePublish}
            disabled={status === 'running'}
            className={`w-full sm:w-auto px-4 py-2 rounded-lg font-semibold text-sm transition-colors shadow-sm ${status === 'idle' || status === 'error' ? 'bg-slate-700 hover:bg-slate-600 text-white' : status === 'running' ? 'bg-slate-500 text-white cursor-wait' : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400'}`}
        >
            {status === 'running' ? 'Publishing…' : status === 'done' ? 'Corpus Published ✓' : 'Publish Legal Corpus (Founder)'}
        </button>
    );
};

const AgentSettings: React.FC<AgentSettingsProps> = ({ firmDetails, onUpdateFirmDetails, currentUser, advanced = false }) => {
    const { addToast } = useUI();
    const { isProperty } = useProduct();
    const { currentUser: authUser, bearerToken } = useAuth();
    const convex = useConvex();
    const saveApiKeyMutation = useMutation(api.myFunctions.saveUserApiKey);
    const [customKey, setCustomKey] = useState('');
    const [hasKey, setHasKey] = useState(false);
    const [showKey, setShowKey] = useState(false);
    const isFirmAdmin = currentUser.role === UserRole.Admin;

    // ── SERVER-SYNCED KEY STATE (2026-09-14) ──────────────────────────────
    // PERSISTENCE FIX: the update-refresh flow used to wipe the local key,
    // after which this panel showed "no key configured" even though the
    // user's key was safe on their user record (user.geminiApiKey, hydrated
    // in-memory by AuthContext for every AI call). Users re-entered keys
    // that were never lost. The panel now reflects the ACCOUNT state: the
    // key is "configured" if EITHER the device copy or the server copy
    // exists, and the footer says where it lives.
    const serverKey = useQuery(
        api.myFunctions.getUserApiKey,
        (authUser?.email && bearerToken) ? { tokenIdentifier: authUser.email, sessionToken: bearerToken } : 'skip'
    );
    const hasServerKey = !!(serverKey && typeof serverKey === 'string' && (serverKey as string).length > 0);

    useEffect(() => {
        const storedGemini = getCustomApiKey();
        if (storedGemini) {
            setHasKey(true);
            setCustomKey('••••••••••••••••');
        }
    }, []);

    // Server copy arrives async — reflect it without clobbering a local key.
    useEffect(() => {
        if (hasServerKey) {
            setHasKey(true);
            setCustomKey((prev) => (prev ? prev : '••••••••••••••••'));
        }
    }, [hasServerKey]);

    const handleToggleShow = () => {
        if (!showKey) {
            if (customKey === '••••••••••••••••') {
                // P1 (2026-09-15): in the B2 world the DEVICE copy can be
                // empty while the key lives on the account (user.geminiApiKey,
                // hydrated in-memory by AuthContext). Revealing only the
                // localStorage copy made "Show" display an EMPTY input —
                // looking exactly like the key had vanished. Fall back to
                // the server copy so the reveal is honest on every device.
                const serverCopy = (typeof serverKey === 'string' && serverKey.length > 0) ? serverKey : '';
                setCustomKey(getCustomApiKey() || serverCopy);
            }
            setShowKey(true);
        } else {
            if (hasKey) setCustomKey('••••••••••••••••');
            setShowKey(false);
        }
    };

    const handleSaveKey = async () => {
        // Strip any mask characters that might have been appended
        const cleanKey = customKey.replace(/•/g, '').trim();
        if (!cleanKey) {
            addToast("Please enter a valid API key.", { type: 'error' });
            return;
        }
        if (cleanKey.length < 30) {
            addToast("That key looks too short. Gemini keys are usually 39 characters starting with 'AIza' (newer keys start with 'AQ.').", { type: 'error' });
            return;
        }
        try {
            setCustomApiKey(cleanKey);
            // P1 (2026-09-15): sync the IN-MEMORY key too. getGeminiApiKey()
            // prefers the in-memory copy (B2 fix) — without this, AI calls
            // kept using the OLD key until the reactive getUserApiKey query
            // re-emitted (or forever, if that mutation errored non-fatally).
            setInMemoryApiKey(cleanKey, 'settings');
            setHasKey(true);
            // Also save to server so it syncs across devices and survives
            // localStorage clearing (refresh, APK reinstall, new device)
            if (currentUser?.email) {
                try {
                    await saveApiKeyMutation({
                        tokenIdentifier: currentUser.email, sessionToken: bearerToken ?? undefined,
                        apiKey: cleanKey,
                    });
                } catch (serverErr) {
                    console.warn('[AgentSettings] Failed to save API key to server:', serverErr);
                    // Still succeed — the key is saved locally
                }
            }
            addToast("Gemini Key saved successfully.", { type: 'success' });
            setCustomKey('••••••••••••••••');
            // R32: verify the freshly-saved key against Google immediately —
            // a typo'd or already-expired key surfaces HERE, not as a chat
            // failure later.
            runKeyHealthCheck({ force: true, toast: true });
        } catch (err: any) {
            addToast("Failed to save key: " + (err.message || "Unknown error"), { type: 'error' });
        }
    };

    const handleClearKey = () => {
        setCustomApiKey(null);
        // P1 (2026-09-15): also drop the in-memory copy — the AuthContext
        // hydration only clears it when the SESSION ends, so a removed key
        // would otherwise keep working (and keep billing) until logout.
        setInMemoryApiKey(null, 'settings');
        setHasKey(false);
        setCustomKey('');
        setKeyHealth(null);
        // Also clear from server (save empty string)
        if (currentUser?.email) {
            saveApiKeyMutation({
                tokenIdentifier: currentUser.email, sessionToken: bearerToken ?? undefined,
                apiKey: '',
            }).catch(() => {});
        }
        addToast("Key removed.", { type: 'info' });
    };

    // When user focuses the input and it contains the mask, clear it
    // so they can type a fresh key without appending to the mask.
    const handleInputFocus = () => {
        if (customKey === '••••••••••••••••') {
            setCustomKey('');
        }
    };

    // ── KEY HEALTH (R32) ───────────────────────────────────────────────────
    // The owner asked: "is there a way for ordinary users to know if their
    // key has expired?" — the panel now probes Google directly (one FREE
    // models.list call, zero generation tokens) and shows a classified
    // status chip: active / expired-or-invalid / quota exhausted /
    // region-restricted / unreachable. Runs automatically once a key is
    // known (device or server copy) and after every save.
    const [keyHealth, setKeyHealth] = useState<ApiKeyHealth | null>(null);
    const [keyHealthChecking, setKeyHealthChecking] = useState(false);
    // RELIABILITY GATE (2026-12-27): the FIRM key save now probes Google
    // BEFORE persisting — a mis-typed key (e.g. a pasted value starting
    // 'AlzaSy' instead of 'AIza') used to save silently and then fail every
    // AI call in the workspace with an unattributed error.
    const [firmKeyChecking, setFirmKeyChecking] = useState(false);

    const runKeyHealthCheck = async (opts: { force?: boolean; toast?: boolean } = {}) => {
        const savedKey = getCustomApiKey() || (typeof serverKey === 'string' && serverKey.length > 0 ? serverKey : undefined);
        const candidate = (customKey && customKey !== '••••••••••••••••') ? customKey.trim() : savedKey;
        if (!candidate) return;
        setKeyHealthChecking(true);
        try {
            // A2: the probe follows the firm's provider — Google's models
            // list, or the OpenAI-compatible endpoint's /models.
            const ai = firmDetails?.aiSettings;
            const cfg = resolveProvider(
                ai?.aiProvider === 'openai-compatible' ? { ...ai, firmGeminiApiKey: candidate } : { firmGeminiApiKey: candidate }
            );
            let h: ApiKeyHealth;
            if (!cfg) {
                h = { status: 'invalid', checkedAt: Date.now(), note: 'Provider is not fully configured (missing key or base URL).' };
            } else {
                const r = await checkProviderKeyHealth(cfg);
                h = {
                    status: r.status === 'unknown' ? 'network' : r.status,
                    checkedAt: Date.now(),
                    note: r.note,
                };
            }
            setKeyHealth(h);
            if (opts.toast) {
                const label = apiKeyHealthLabel(h);
                addToast(
                    h.status === 'valid' ? 'Key active — AI is ready.' : `${label}. ${h.note ?? ''}`,
                    { type: h.status === 'valid' ? 'success' : h.status === 'quota' || h.status === 'region' ? 'warning' : 'error' }
                );
            }
        } finally {
            setKeyHealthChecking(false);
        }
    };

    // Auto-check once a key is visible to the panel (device or server copy).
    useEffect(() => {
        if (hasKey || hasServerKey) {
            runKeyHealthCheck();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hasKey, hasServerKey]);

    // Build the agent list dynamically based on product (Vega vs Atrium).
    // AGENTS HONESTY AUDIT (owner brief 2026-12-15): verified against the
    // codebase — every agent below runs AUTOMATICALLY as part of the
    // assistant pipeline; none supports per-agent enable/disable (no such
    // config exists in the frontend or in Convex). The only real switches
    // are the firm-wide AI toggle, the provider choice and the API keys
    // above — so this list is informational rows with trigger badges, NOT
    // toggles. Product accuracy: Research Studio is legal-only
    // (requiredProduct="legal" on the route), so the Research agent row
    // appears on the Vega list only.
    const agentList = isProperty ? [
        { icon: <ZapIcon className="w-3.5 h-3.5" />, name: 'ARIA Chat', desc: 'Conversational assistant for portfolio & tenant queries.', trigger: 'On Demand' },
        { icon: <DocumentIcon className="w-3.5 h-3.5" />, name: 'ALDIA', desc: 'Document intelligence — summaries, key clauses, risks.', trigger: 'On Upload' },
        { icon: <LockClosedIcon className="w-3.5 h-3.5" />, name: 'PII Shield', desc: 'Redacts NIN, BVN, account numbers from TEXT before AI processing. Attached/binary files are transmitted for analysis unredacted.', trigger: 'Auto' },
        { icon: <BrainIcon className="w-3.5 h-3.5" />, name: 'Brain Memory', desc: 'Vector recall over your firm\'s documents & notes.', trigger: 'On Search' },
    ] : [
        { icon: <ZapIcon className="w-3.5 h-3.5" />, name: 'ALOA Chat', desc: 'Conversational assistant for matters, drafting & finance.', trigger: 'On Demand' },
        { icon: <DocumentIcon className="w-3.5 h-3.5" />, name: 'ALDIA', desc: 'Document intelligence — summaries, key clauses, risks.', trigger: 'On Upload' },
        { icon: <ShieldCheckIcon className="w-3.5 h-3.5" />, name: 'RPC Review', desc: 'Ethics & accuracy check, built into ALDIA.', trigger: 'After Analysis' },
        { icon: <LockClosedIcon className="w-3.5 h-3.5" />, name: 'PII Shield', desc: 'Redacts NIN, BVN, account numbers from TEXT before AI processing. Attached/binary files are transmitted for analysis unredacted.', trigger: 'Auto' },
        { icon: <BrainIcon className="w-3.5 h-3.5" />, name: 'Brain Memory', desc: 'Vector recall over your firm\'s documents & notes.', trigger: 'On Search' },
        { icon: <SearchIcon className="w-3.5 h-3.5" />, name: 'Research', desc: 'Multi-source legal research with citations.', trigger: 'In Studio' },
        { icon: <ScalesIcon className="w-3.5 h-3.5" />, name: 'Tax Compliance', desc: 'Nigerian tax analysis on expenses.', trigger: 'In Expense Form' },
    ];

    return (
        <div className="space-y-5">
            <div className="bg-white dark:bg-zinc-800 rounded-lg p-5 border border-slate-200 dark:border-zinc-700 shadow-sm">
                <div className="flex items-center gap-3">
                    <div className="p-2 bg-primary-100 dark:bg-primary-900/30 rounded-lg">
                        <ZapIcon className="w-5 h-5 text-primary-600 dark:text-primary-400" />
                    </div>
                    <div>
                        <h2 className="text-xl font-bold text-slate-900 dark:text-white">AI Assistant</h2>
                        <p className="text-xs text-slate-600 dark:text-zinc-400">Configure your personal API access and review active agents.</p>
                    </div>
                </div>
            </div>

            <SettingsCard title="API Key Configuration" id="api-config">
                <p className="text-xs text-slate-600 dark:text-zinc-400 mb-3">
                    Enter your Google Gemini API Key. Used for Chat, Drafting, and Analysis — it syncs to your
                    PracticePro account so it survives app updates and follows you to new devices.
                </p>

                <div className="flex flex-col sm:flex-row gap-3 items-end">
                    <div className="flex-grow w-full relative">
                        <label className="block text-2xs font-bold text-slate-500 uppercase mb-1">
                            Gemini API Key
                        </label>
                        <div className="relative">
                            <input autoComplete="off" data-lpignore="true"
                                type={showKey ? "text" : "password"}
                                value={customKey}
                                onChange={(e) => setCustomKey(e.target.value)}
                                onFocus={handleInputFocus}
                                placeholder="AIzaSy..."
                                className="w-full p-2.5 bg-slate-50 dark:bg-zinc-800 border border-slate-300 dark:border-zinc-600 rounded-lg text-base focus:ring-primary-500 focus:border-primary-500 pr-10"
                            />
                            <button
                                onClick={handleToggleShow}
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                                title={showKey ? "Hide API Key" : "Show API Key"}
                            >
                                {showKey ? <EyeOffIcon className="w-4 h-4" /> : <EyeIcon className="w-4 h-4" />}
                            </button>
                        </div>
                    </div>
                    <div className="flex gap-2 w-full sm:w-auto">
                        <button
                            onClick={handleSaveKey}
                            className="px-4 py-2.5 bg-primary-600 text-white rounded-lg font-bold text-sm hover:bg-primary-700 shadow-sm flex-grow sm:flex-grow-0 transition-colors active:scale-95"
                        >
                            Save Key
                        </button>
                        <button
                            onClick={() => runKeyHealthCheck({ force: true, toast: true })}
                            className="px-4 py-2.5 bg-primary-100 text-primary-700 dark:bg-primary-900/30 dark:text-primary-400 rounded-lg font-bold text-sm hover:bg-primary-200 dark:hover:bg-primary-900/50 transition-colors"
                            title="Check key health (free — verifies the key with Google)"
                        >
                            {keyHealthChecking ? (
                                <svg className="w-5 h-5 animate-spin" viewBox="0 0 24 24" fill="none">
                                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                                </svg>
                            ) : (
                                <ZapIcon className="w-5 h-5" />
                            )}
                        </button>
                        {hasKey && (
                            <button
                                onClick={handleClearKey}
                                className="px-4 py-2.5 bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400 rounded-lg font-bold text-sm hover:bg-red-200 dark:hover:bg-red-900/50 transition-colors"
                            >
                                <TrashIcon className="w-5 h-5" />
                            </button>
                        )}
                    </div>
                </div>

                {/* ── Key health status (R32) — the ordinary-user answer to
                    "has my key expired?" Classified chip, auto-checked. */}
                {hasKey && (keyHealthChecking || keyHealth) && (
                    <div className={`mt-3 flex items-start gap-2.5 rounded-xl border p-3 text-xs leading-relaxed ${
                        keyHealth?.status === 'invalid'
                            ? 'border-red-200 bg-red-50 dark:border-red-900/40 dark:bg-red-900/20'
                            : 'border-slate-200 bg-slate-50 dark:border-zinc-700 dark:bg-zinc-800/60'
                    }`}>
                        {keyHealthChecking ? (
                            <>
                                <svg className="w-4 h-4 mt-0.5 animate-spin text-slate-400" viewBox="0 0 24 24" fill="none">
                                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                                </svg>
                                <span className="text-slate-500 dark:text-zinc-400">Checking your key with Google…</span>
                            </>
                        ) : keyHealth && (
                            <>
                                <span className={`mt-0.5 w-2.5 h-2.5 rounded-full flex-shrink-0 ${
                                    keyHealth.status === 'valid' ? 'bg-emerald-500' :
                                    keyHealth.status === 'invalid' ? 'bg-red-500' :
                                    keyHealth.status === 'quota' ? 'bg-amber-500' :
                                    keyHealth.status === 'region' ? 'bg-sky-500' : 'bg-slate-400'
                                }`} aria-hidden="true" />
                                <span>
                                    <b className={
                                        keyHealth.status === 'invalid' ? 'text-red-700 dark:text-red-400' :
                                        'text-slate-800 dark:text-zinc-200'
                                    }>{apiKeyHealthLabel(keyHealth)}</b>
                                    <span className="text-slate-500 dark:text-zinc-400"> — {keyHealth.note}</span>
                                    {keyHealth.status === 'invalid' && (
                                        <a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noreferrer" className="ml-1 font-bold text-primary-600 dark:text-primary-400 underline">Create a new free key →</a>
                                    )}
                                    <span className="block text-2xs text-slate-400 dark:text-zinc-500 mt-1">
                                        Checked {new Date(keyHealth.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · re-check any time with the ⚡ button
                                    </span>
                                </span>
                            </>
                        )}
                    </div>
                )}

                <div className="mt-3 flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                        <LockClosedIcon className="w-3 h-3" />
                        <span>
                            {hasKey
                                ? (hasServerKey
                                    ? 'Saved to your PracticePro account — works on every device and update.'
                                    : 'Saved on this device.')
                                : 'Encrypted in transit. Used only for your own AI requests.'}
                        </span>
                    </div>
                    <a
                        href="https://aistudio.google.com/app/apikey"
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-primary-50 dark:bg-primary-900/20 text-primary-700 dark:text-primary-400 rounded-lg text-xs font-bold hover:bg-primary-100 dark:hover:bg-primary-900/40 transition-colors"
                    >
                        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
                        </svg>
                        Get your free API key
                    </a>
                </div>
            </SettingsCard>

            {isFirmAdmin ? (
                <>
                    <SettingsCard title="Firm-Wide API Keys & Provider (Admin Only)" id="firm-keys">
                        <p className="text-xs text-slate-600 dark:text-zinc-400 mb-3">
                            Set a fallback API key for the entire firm. Used when a user hasn't set their own personal key.
                        </p>

                        {/* SIMPLE MODE note (owner spec 2026-13-12): the granular
                            provider/base-URL/model surface is an Advanced control;
                            Simple keeps the fallback key + a one-line hint that
                            the firm currently rides Google Gemini by default. */}
                        {!advanced && (
                            <div className="mb-3 p-3 rounded-lg bg-slate-50 dark:bg-zinc-800/70 border border-slate-200 dark:border-zinc-700 text-2xs leading-relaxed text-slate-500 dark:text-zinc-400">
                                Provider: <b className="text-slate-700 dark:text-zinc-200">Google Gemini</b> (default). Switch to <b>Advanced mode</b> (top of Settings) to route AI through your own OpenAI-compatible endpoint instead.
                            </div>
                        )}

                        {/* A2 — the escape hatch: run the assistant on any
                            OpenAI-compatible endpoint instead of Google.
                            ADVANCED-ONLY (the settings Simple/Advanced spec). */}
                        {advanced && (
                        <div className="mb-3">
                            <label className="block text-2xs font-bold text-slate-500 uppercase mb-1.5">AI Provider</label>
                            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="AI provider">
                                {([
                                    { id: 'gemini', label: 'Google Gemini', hint: 'Default — aistudio.google.com key' },
                                    { id: 'openai-compatible', label: 'OpenAI-compatible', hint: 'OpenRouter · Groq · vLLM · Ollama' },
                                ] as const).map((opt) => {
                                    const active = (firmDetails.aiSettings?.aiProvider || 'gemini') === opt.id;
                                    return (
                                        <Button
                                            key={opt.id}
                                            variant="bare"
                                            role="radio"
                                            aria-checked={active}
                                            onClick={() => {
                                                onUpdateFirmDetails({
                                                    ...firmDetails,
                                                    aiSettings: {
                                                        ...firmDetails.aiSettings,
                                                        enableAllAiFeatures: firmDetails.aiSettings?.enableAllAiFeatures ?? true,
                                                        enableJurisdictionalAnalysis: firmDetails.aiSettings?.enableJurisdictionalAnalysis ?? false,
                                                        aiProvider: opt.id,
                                                    }
                                                });
                                                addToast(opt.id === 'gemini' ? 'Provider: Google Gemini.' : 'Provider: OpenAI-compatible — set the base URL, key and models below.', { type: 'info' });
                                            }}
                                            className={`text-left rounded-xl border px-3 py-2.5 transition-colors duration-150 active:scale-[0.98] ${
                                                active
                                                    ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/25'
                                                    : 'border-slate-300 dark:border-zinc-700 hover:border-slate-400 dark:hover:border-zinc-500 bg-slate-50 dark:bg-zinc-800'
                                            }`}
                                        >
                                            <span className="block text-sm font-bold text-slate-800 dark:text-zinc-100">{opt.label}</span>
                                            <span className="block text-2xs text-slate-500 dark:text-zinc-400 mt-0.5">{opt.hint}</span>
                                        </Button>
                                    );
                                })}
                            </div>
                            <p className="text-2xs text-slate-500 dark:text-zinc-500 mt-1.5 leading-relaxed">
                                OpenAI-compatible runs every ALOA/ARIA chat, draft and self-review through your own endpoint and key — the way out when Google retires a model for new accounts, or billing from your region fails. Server-side conveniences (proactive briefings, dictation) stay on Google.
                            </p>
                        </div>
                        )}

                        {advanced && firmDetails.aiSettings?.aiProvider === 'openai-compatible' && (
                            <div className="mb-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                    <Input
                                        label="Base URL"
                                        type="url"
                                        autoComplete="off"
                                        placeholder="https://openrouter.ai/api/v1"
                                        defaultValue={firmDetails.aiSettings?.openaiBaseUrl || ''}
                                        onBlur={(e) => {
                                            const val = e.target.value.trim().replace(/\/+$/, '');
                                            if (val !== (firmDetails.aiSettings?.openaiBaseUrl || '')) {
                                                onUpdateFirmDetails({
                                                    ...firmDetails,
                                                    aiSettings: {
                                                        ...firmDetails.aiSettings,
                                                        openaiBaseUrl: val,
                                                    }
                                                });
                                                addToast("Provider base URL updated.", { type: 'success' });
                                            }
                                        }}
                                        className="w-full p-2.5 bg-slate-50 dark:bg-zinc-800 border border-slate-300 dark:border-zinc-600 rounded-lg text-sm focus:ring-primary-500 focus:border-primary-500"
                                    />
                                </div>
                                <div>
                                    <Input
                                        label="Models (fast → strong, comma-separated)"
                                        type="text"
                                        autoComplete="off"
                                        placeholder="llama-3.3-70b-instruct, gpt-4o"
                                        defaultValue={(firmDetails.aiSettings?.openaiModels || []).join(', ')}
                                        onBlur={(e) => {
                                            const val = e.target.value.split(',').map((m) => m.trim()).filter(Boolean);
                                            if (val.join(',') !== (firmDetails.aiSettings?.openaiModels || []).join(',')) {
                                                onUpdateFirmDetails({
                                                    ...firmDetails,
                                                    aiSettings: {
                                                        ...firmDetails.aiSettings,
                                                        openaiModels: val,
                                                    }
                                                });
                                                addToast("Model ladder updated.", { type: 'success' });
                                            }
                                        }}
                                        className="w-full p-2.5 bg-slate-50 dark:bg-zinc-800 border border-slate-300 dark:border-zinc-600 rounded-lg text-sm focus:ring-primary-500 focus:border-primary-500"
                                    />
                                </div>
                            </div>
                        )}

                        <div>
                            <label className="block text-2xs font-bold text-slate-500 uppercase mb-1">
                                {firmDetails.aiSettings?.aiProvider === 'openai-compatible' ? 'Firm Provider Key' : 'Firm Gemini Key (Google)'}
                            </label>
                            {/* S2 (security spine): WRITE-ONLY input. Firm Gemini keys
                                are stored server-side and REDACTED from reads — the
                                value never renders back into the browser. Empty means
                                "leave the stored key untouched" (the server-side merge
                                in updateFirmSettings preserves it); typing a new key
                                replaces it; the Clear button removes it explicitly. */}
                            <div className="flex items-center gap-2">
                                <input autoComplete="off" data-lpignore="true"
                                    type="password"
                                    disabled={firmKeyChecking}
                                    placeholder={firmDetails.aiSettings?.aiProvider === 'openai-compatible'
                                        ? 'sk-or-... / gsk_... (Firm Fallback)'
                                        : (firmDetails.aiSettings?.firmGeminiKeySet
                                            ? 'A firm key is configured (stored server-side) — enter a new key to replace it'
                                            : 'AIzaSy... (stored server-side, never shown again)')}
                                    defaultValue={firmDetails.aiSettings?.aiProvider === 'openai-compatible' ? (firmDetails.aiSettings?.firmGeminiApiKey || '') : ''}
                                    onBlur={async (e) => {
                                        const val = e.target.value.trim();
                                        if (firmDetails.aiSettings?.aiProvider === 'openai-compatible') {
                                            // OpenAI-compatible keys are needed client-side by design
                                            // (direct calls to the firm's chosen endpoint) — write through.
                                            if (val !== (firmDetails.aiSettings?.firmGeminiApiKey || '')) {
                                                onUpdateFirmDetails({
                                                    ...firmDetails,
                                                    aiSettings: {
                                                        ...firmDetails.aiSettings,
                                                        enableAllAiFeatures: firmDetails.aiSettings?.enableAllAiFeatures ?? true,
                                                        enableJurisdictionalAnalysis: firmDetails.aiSettings?.enableJurisdictionalAnalysis ?? false,
                                                        firmGeminiApiKey: val,
                                                    }
                                                });
                                                addToast('Firm provider key updated.');
                                            }
                                            return;
                                        }
                                        // Gemini: empty = preserve the server-stored key.
                                        if (!val) return;
                                        // RELIABILITY GATE (2026-12-27): probe the key against
                                        // Google BEFORE persisting. An invalid key used to save
                                        // silently and then break EVERY AI call in the workspace
                                        // (chat, packet drafting, embeddings) with an error that
                                        // blamed the platform. A rejected key is never saved.
                                        setFirmKeyChecking(true);
                                        try {
                                            const h = await checkGeminiKeyHealth(val, { force: true });
                                            if (h.status === 'invalid') {
                                                addToast(`Firm Gemini key NOT saved — ${h.note || 'Google rejected this key.'} Valid Google keys start with 'AIza'. Fix the value and blur again.`, { type: 'error' });
                                                return; // keep the value in the field for correction
                                            }
                                            if (h.status === 'quota') {
                                                addToast('Firm Gemini key saved — note: its quota is currently exhausted; calls will fail until it resets.', { type: 'warning' });
                                            } else if (h.status === 'network' || h.status === 'region') {
                                                addToast('Firm Gemini key saved (could not fully verify against Google from this network — the first AI call will confirm).', { type: 'warning' });
                                            } else {
                                                addToast('Firm Gemini Key verified with Google and saved — stored server-side. AI calls now route through the platform proxy.', { type: 'success' });
                                            }
                                            onUpdateFirmDetails({
                                                ...firmDetails,
                                                aiSettings: {
                                                    ...firmDetails.aiSettings,
                                                    enableAllAiFeatures: firmDetails.aiSettings?.enableAllAiFeatures ?? true,
                                                    enableJurisdictionalAnalysis: firmDetails.aiSettings?.enableJurisdictionalAnalysis ?? false,
                                                    firmGeminiApiKey: val,
                                                    firmGeminiKeySet: true,
                                                }
                                            });
                                            e.target.value = '';
                                        } finally {
                                            setFirmKeyChecking(false);
                                        }
                                    }}
                                    className="w-full p-2.5 bg-slate-50 dark:bg-zinc-800 border border-slate-300 dark:border-zinc-600 rounded-lg text-sm focus:ring-primary-500 focus:border-primary-500"
                                />
                                {firmDetails.aiSettings?.aiProvider !== 'openai-compatible' && (firmDetails.aiSettings?.firmGeminiKeySet || firmDetails.aiSettings?.firmGeminiApiKey) && (
                                    <Button
                                        variant="danger"
                                        size="sm"
                                        onClick={() => {
                                            onUpdateFirmDetails({
                                                ...firmDetails,
                                                aiSettings: {
                                                    ...firmDetails.aiSettings,
                                                    enableAllAiFeatures: firmDetails.aiSettings?.enableAllAiFeatures ?? true,
                                                    enableJurisdictionalAnalysis: firmDetails.aiSettings?.enableJurisdictionalAnalysis ?? false,
                                                    firmGeminiApiKey: '',
                                                    firmGeminiKeySet: false,
                                                }
                                            });
                                            addToast('Firm Gemini key removed. Users will need their own key (Settings → AI Settings).');
                                        }}
                                    >
                                        Remove
                                    </Button>
                                )}
                            </div>
                            {firmDetails.aiSettings?.aiProvider !== 'openai-compatible' && (
                                <p className="text-2xs text-slate-400 dark:text-zinc-500 mt-1">
                                    The firm key is stored server-side and never displayed again. Members' AI requests use it through the platform proxy — no key on their devices.
                                </p>
                            )}
                        </div>
                    </SettingsCard>

                    {/* ADVANCED-ONLY cards (the settings Simple/Advanced spec):
                        the memory index, the legal-knowledge corpus tools and the
                        agents registry are technical surfaces — hidden in Simple,
                        with one line saying where they went. */}
                    {advanced && (
                    <>
                    <SettingsCard title="Brain — Memory Index" id="brain-index">
                        <p className="text-xs text-slate-600 dark:text-zinc-400 mb-3">
                            {`${getAssistantName(isProperty)}'s memory is built from your ${isProperty ? "portfolio's" : "firm's"} documents and notes. This allows the AI to recall specific facts instead of guessing.`}
                        </p>
                        <SeedBrainButton
                            firmId={firmDetails.id}
                            scope={isProperty ? 'property' : 'legal'}
                            addToast={addToast}
                            convex={convex}
                        />
                        <div className="mt-3 p-2.5 rounded-lg bg-indigo-50 dark:bg-indigo-900/20 border border-indigo-200 dark:border-indigo-700/40 text-2xs text-indigo-700 dark:text-indigo-300 leading-relaxed">
                            <span className="font-bold">Note:</span> Memory (vector embeddings) is stored in your firm's database, tied to your <code className="font-mono bg-indigo-100 dark:bg-indigo-800/40 px-1 rounded">firmId</code>. You can rotate your Gemini key at any time without losing indexed memories.
                        </div>
                    </SettingsCard>

                    <SettingsCard title="Legal Knowledge — Rules & Forms Index" id="legal-knowledge-index">
                        <p className="text-xs text-slate-600 dark:text-zinc-400 mb-3">
                            {`${getAssistantName(false)}'s shared Nigerian legal knowledge base: rules of court (Lagos, FHC, appellate, NICN), statutes (CFRN, CAMA, Evidence Act, Tenancy Law, Sheriffs Act), practice guides and court/registry forms — retrieved with citations and verification status when you ask procedural questions. Founders seed updates; this button embeds new corpus entries for search.`}
                        </p>
                        <BuildLegalIndexButton addToast={addToast} convex={convex} />
                        {currentUser?.role === 'Founder' && (
                            <div className="mt-3">
                                <p className="text-2xs text-slate-500 dark:text-zinc-500 mb-1.5">
                                    Founder tools — publish corpus updates (idempotent; never clobbers verifications or embeddings), then re-index:
                                </p>
                                <PublishLegalCorpusButton addToast={addToast} convex={convex} />
                            </div>
                        )}
                    </SettingsCard>

                    <SettingsCard title="Active AI Agents" id="agent-config">
                        <p className="text-xs text-slate-600 dark:text-zinc-400 mb-3">
                            These agents run automatically as part of your AI assistant — no per-agent configuration needed.
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {agentList.map((a) => (
                                <AgentRow key={a.name} icon={a.icon} name={a.name} desc={a.desc} trigger={a.trigger} />
                            ))}
                        </div>
                    </SettingsCard>
                    </>
                    )}
                    {!advanced && (
                        <p className="text-2xs text-slate-400 dark:text-zinc-500 leading-relaxed">
                            Memory indexing, the legal-knowledge corpus and the agents registry are visible in Advanced mode (top of Settings).
                        </p>
                    )}
                </>
            ) : (
                <div className="p-4 bg-slate-50 dark:bg-zinc-800 rounded-lg text-center text-sm text-slate-500">
                    <p>Only Administrators can configure firm-wide agents.</p>
                </div>
            )}
        </div>
    );
};

export default AgentSettings;
