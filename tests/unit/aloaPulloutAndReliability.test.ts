/**
 * ALOA Pullout First-Screen UX, Live Attention Synchronisation &
 * First-Attempt AI Reliability test suite (2027-01-02).
 */
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
    buildAttentionFeed,
    filterLiveInsights,
    type AttentionInsight,
    type AttentionTask,
} from '../../src/utils/attentionCentre';
import {
    AiStreamError,
    classifyAiError,
    computeBackoffMs,
    executeWithTransientRecovery,
    parseRetryAfterMs,
    parseSseBuffer,
} from '../../src/utils/aiReliability';
import { updateTaskStatus } from '../../convex/myFunctions';
import { sha256Hex } from '../../convex/sha256';

describe('Workstream A — ALOA pullout initial screen & scroll policy', () => {
    const aloaChatSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/aloa/AloaChat.tsx'),
        'utf8',
    );

    it('removes buildAloaSuggestions cards from AloaChat empty state while keeping core controls', () => {
        expect(aloaChatSrc).not.toContain('buildAloaSuggestions');
        expect(aloaChatSrc).not.toContain('askSuggestions.map');
        expect(aloaChatSrc).toContain('How can I help');
        expect(aloaChatSrc).toContain('Urgent — View');
        expect(aloaChatSrc).toContain('Attention — View');
        expect(aloaChatSrc).toContain('Briefing Ready');
        expect(aloaChatSrc).toContain('Dictate with Vox');
        expect(aloaChatSrc).toContain('Open Court Mode');
    });

    it('opens empty/new Ask conversations at the top and guards ResizeObserver against pinning empty state', () => {
        expect(aloaChatSrc).toContain('const hasMessagesRef = useRef(displayMessages.length > 0)');
        expect(aloaChatSrc).toContain('if (isFollowingLatestRef.current && hasMessagesRef.current)');
        expect(aloaChatSrc).toContain('el.scrollTo({ top: 0, behavior:');
    });
});

describe('Workstream B — Live task completion synchronisation to ALOA attention', () => {
    const TODAY = '2027-01-02';
    const tasks: AttentionTask[] = [
        { id: 't-1', title: 'File motion on notice', status: 'todo', dueDate: '2026-12-28', priority: 'High' },
        { id: 't-2', title: 'Serve hearing notice', status: 'In Progress', dueDate: '2026-12-29', priority: 'Medium' },
    ];
    const insights: AttentionInsight[] = [
        {
            _id: 'ins-1',
            category: 'deadline',
            severity: 'critical',
            title: 'Overdue Task: File motion on notice',
            body: '5 days overdue',
            entityType: 'task',
            entityId: 't-1',
        },
        {
            _id: 'ins-briefing',
            category: 'briefing',
            severity: 'info',
            title: 'Morning Briefing',
            body: 'Today you have 1 overdue task: File motion on notice.',
            entityType: 'firm',
        },
    ];

    it('surfaces open overdue task and its task-linked insight before completion', () => {
        const feed = buildAttentionFeed({
            userId: 'u-1',
            isFirmWide: true,
            canViewBilling: true,
            hasPropertyFeatures: false,
            tasks,
            insights,
            todayDayKey: TODAY,
        });
        expect(feed.items.some((i) => i.key === 'task:t-1')).toBe(true);
        expect(feed.items.some((i) => i.key === 'insight:ins-1')).toBe(true);
        expect(feed.items.some((i) => i.key === 'insight:ins-briefing')).toBe(true);
    });

    it('excludes task and task-linked insight when task transitions to Done/Completed while keeping other overdue tasks and briefing snapshots', () => {
        for (const doneStatus of ['Done', 'done', 'Completed', 'completed', 'complete']) {
            const updatedTasks: AttentionTask[] = [
                { ...tasks[0], status: doneStatus, completedAt: '2027-01-02T10:00:00Z' },
                tasks[1],
            ];
            const liveInsights = filterLiveInsights(insights, updatedTasks);
            expect(liveInsights.some((i) => i._id === 'ins-1')).toBe(false);
            expect(liveInsights.some((i) => i._id === 'ins-briefing')).toBe(true);

            const feed = buildAttentionFeed({
                userId: 'u-1',
                isFirmWide: true,
                canViewBilling: true,
                hasPropertyFeatures: false,
                tasks: updatedTasks,
                insights,
                todayDayKey: TODAY,
            });
            expect(feed.items.some((i) => i.key === 'task:t-1')).toBe(false);
            expect(feed.items.some((i) => i.key === 'insight:ins-1')).toBe(false);
            expect(feed.items.some((i) => i.key === 'task:t-2')).toBe(true);
            expect(feed.items.some((i) => i.key === 'insight:ins-briefing')).toBe(true);
        }
    });

    it('does not treat unknown status as completed', () => {
        const unknownTasks: AttentionTask[] = [
            { ...tasks[0], status: 'mystery_status' },
        ];
        const feed = buildAttentionFeed({
            userId: 'u-1',
            isFirmWide: true,
            canViewBilling: true,
            hasPropertyFeatures: false,
            tasks: unknownTasks,
            insights,
            todayDayKey: TODAY,
        });
        expect(feed.items.some((i) => i.key === 'task:t-1')).toBe(true);
    });

    it('updateTaskStatus dismisses task-linked proactive_insights in Convex when marked Done', async () => {
        const now = Date.now();
        const tables: Record<string, any[]> = {
            users: [{ _id: 'u1', email: 'lawyer@firm.test', firmId: 'firm-1', role: 'Lawyer' }],
            sessions: [{ _id: 's1', tokenHash: sha256Hex('tok-1'), userId: 'u1', expiresAt: now + 60_000 }],
            tasks: [{ _id: 'task_db_1', id: 't-1', firmId: 'firm-1', title: 'File motion', status: 'todo' }],
            proactive_insights: [
                { _id: 'ins_1', firmId: 'firm-1', entityType: 'task', entityId: 't-1', dismissed: false },
                { _id: 'ins_2', firmId: 'firm-1', entityType: 'task', entityId: 't-other', dismissed: false },
            ],
            workflow_events: [],
            automation_rules: [],
        };
        const db: any = {
            get: async (id: string) => {
                for (const rows of Object.values(tables)) {
                    const hit = rows.find((r) => r._id === id);
                    if (hit) return hit;
                }
                return null;
            },
            patch: async (id: string, patch: Record<string, any>) => {
                for (const rows of Object.values(tables)) {
                    const idx = rows.findIndex((r) => r._id === id);
                    if (idx >= 0) {
                        rows[idx] = { ...rows[idx], ...patch };
                        return;
                    }
                }
            },
            insert: async (t: string, doc: any) => {
                const _id = `${t}_${(tables[t]?.length ?? 0) + 1}`;
                if (!tables[t]) tables[t] = [];
                tables[t].push({ _id, ...doc });
                return _id;
            },
            query: (t: string) => {
                const rows = tables[t] || [];
                return {
                    withIndex: (_idx: string, pred: (q: any) => any) => {
                        const filters: Record<string, any> = {};
                        const q: any = { eq: (f: string, v: any) => { filters[f] = v; return q; } };
                        pred(q);
                        const matched = () => rows.filter((r) => Object.entries(filters).every(([k, v]) => r[k] === v));
                        return { first: async () => matched()[0] ?? null, collect: async () => matched() };
                    },
                    collect: async () => [...rows],
                };
            },
        };

        await (updateTaskStatus as any)._handler(
            { db, auth: { getUserIdentity: async () => null } },
            { taskId: 'task_db_1', status: 'Done', sessionToken: 'tok-1' },
        );

        expect(tables.tasks[0].status).toBe('Done');
        expect(tables.proactive_insights[0].dismissed).toBe(true);
        expect(tables.proactive_insights[1].dismissed).toBe(false);
    });
});

describe('Workstream C — SSE parsing, error classification & bounded automatic recovery', () => {
    it('parseSseBuffer handles CRLF, split chunks, multiple events, [DONE], and final flush', () => {
        const chunk1 = 'data: {"text":"Hello"}\r\n\r\ndata: {"te';
        const p1 = parseSseBuffer(chunk1, false);
        expect(p1.events).toEqual(['{"text":"Hello"}']);
        expect(p1.remaining).toBe('data: {"te');
        expect(p1.sawDone).toBe(false);

        const chunk2 = p1.remaining + 'xt":" world"}\n\ndata: [DONE]\n\ndata: {"final":true}';
        const p2 = parseSseBuffer(chunk2, false);
        expect(p2.events).toEqual(['{"text":" world"}']);
        expect(p2.sawDone).toBe(true);
        expect(p2.remaining).toBe('data: {"final":true}');

        const flushed = parseSseBuffer(p2.remaining, true);
        expect(flushed.events).toEqual(['{"final":true}']);
        expect(flushed.remaining).toBe('');
    });

    it('classifyAiError distinguishes transient vs permanent errors', () => {
        expect(classifyAiError(new AiStreamError('Stream failed (503): overloaded', { httpStatus: 503 })).retryable).toBe(true);
        expect(classifyAiError(new AiStreamError('Stream failed (429): rate limit', { httpStatus: 429, retryAfterMs: 1200 })).retryable).toBe(true);
        expect(classifyAiError(new AiStreamError('stalled mid-stream', { categoryHint: 'transient_stream_stall' })).retryable).toBe(true);
        expect(classifyAiError(new TypeError('Failed to fetch')).retryable).toBe(true);

        expect(classifyAiError(new Error('No Gemini API key configured')).retryable).toBe(false);
        expect(classifyAiError(new AiStreamError('Stream failed (401): Unauthorized', { httpStatus: 401 })).retryable).toBe(false);
        expect(classifyAiError(new AiStreamError('Stream failed (403): API key not valid', { httpStatus: 403 })).retryable).toBe(false);
        expect(classifyAiError(new Error('Request cancelled.')).retryable).toBe(false);
        expect(classifyAiError(new Error('Request timed out after 120 seconds.')).retryable).toBe(false);
    });

    it('executeWithTransientRecovery recovers transient failures within budget without retrying permanent errors', async () => {
        const onRecovering = vi.fn();
        let calls = 0;
        const ok = await executeWithTransientRecovery(
            async () => {
                calls++;
                if (calls === 1) {
                    throw new AiStreamError('Stream failed (503): overloaded', { httpStatus: 503, retryAfterMs: 10 });
                }
                return 'Recovered answer';
            },
            { maxRecoveries: 2, onRecovering },
        );
        expect(ok.result).toBe('Recovered answer');
        expect(ok.attempts).toBe(2);
        expect(ok.recovered).toBe(true);
        expect(onRecovering).toHaveBeenCalledTimes(1);

        let permCalls = 0;
        await expect(
            executeWithTransientRecovery(
                async () => {
                    permCalls++;
                    throw new AiStreamError('Stream failed (401): Unauthorized', { httpStatus: 401 });
                },
                { maxRecoveries: 2 },
            ),
        ).rejects.toThrow(/401/);
        expect(permCalls).toBe(1);
    });

    it('parseRetryAfterMs and computeBackoffMs respect bounds and deadline budget', () => {
        expect(parseRetryAfterMs('2')).toBe(2000);
        expect(parseRetryAfterMs('999')).toBe(15000);
        expect(computeBackoffMs(0, 5000, 3000)).toBe(1500);
    });
});
