/**
 * Visual harness for the rebuilt Estate Operations page (2026-12-16).
 *
 * WHY: the owner's complaint was that the page did not make sense on sight.
 * There is no Convex backend in this sandbox, so the real app cannot boot —
 * but the COMPONENT can still be rendered for real: mock the four context
 * hooks + convex/react, render to static markup, wrap it in the document
 * shell and the compiled stylesheet, then screenshot it with Playwright.
 *
 * Run: npx vitest run scripts/render-ops-preview.test.ts
 * Output: /tmp/render/ops-preview.html (+ screenshots taken by the caller)
 */
import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import React from 'react';
import { writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { cycleStart } from '../../src/utils/operationsCadence';
import { join } from 'node:path';

vi.mock('../../src/contexts/AuthContext', async () => {
    const React = (await import('react')).default;
    const ctx = React.createContext({
        currentUser: {
            id: 'user_1',
            firmId: 'firm_1',
            email: 'pm@example.com',
            name: 'Adaeze Okafor',
            operationalRole: undefined,
        },
        bearerToken: 'tok',
    });
    return { useAuth: () => React.useContext(ctx), AuthContext: ctx };
});

vi.mock('../../src/contexts/CoreContext', () => ({
    useCoreState: () => ({
        coreState: {
            properties: [
                { _id: 'p1', name: 'Ikorodu Garden Estates', address: '12 Granite Close, Ikorodu' },
                { _id: 'p2', name: 'Lekki Phase 1 Villas', address: '8 Admiralty Way, Lekki' },
            ],
        },
    }),
}));

vi.mock('../../src/contexts/UIContext', () => ({
    useUI: () => ({
        openModal: vi.fn(),
        addToast: vi.fn(),
        navigateTo: vi.fn(),
    }),
}));

// The page now mounts THREE queries (settings, cadence state, contacts).
// Convex query refs stringify with the function name, so the mock can serve
// each one its own shape — which is what makes the render show a ticked
// row, a task-active row, a custom template AND the contact strip at once.
let queryCallCount = 0;

vi.mock('convex/react', () => ({
    useQuery: (_queryRef: unknown, args: any) => {
        // Convex function references are opaque proxies (no primitive
        // conversion), so the harness routes on the ARGS shape + call order:
        // the cadence-state call uniquely carries periodStarts; settings and
        // contacts share a shape, and the component mounts them in the order
        // settings → cadence → contacts, so call #3 is the directory read.
        if (args?.periodStarts) {
            return {
                dispatches: [
                    {
                        key: 'weekly::Open maintenance ticket SLA review',
                        cycle: 'weekly',
                        itemKey: 'Open maintenance ticket SLA review',
                        // Must equal the REAL current period start or the row
                        // state machine will not match it (same clock as the app).
                        periodStart: cycleStart('weekly'),
                        source: 'builtin',
                        templateId: null,
                        taskId: 'task_9',
                        taskStatus: 'todo',
                        taskTitle: '[Week] Open maintenance ticket SLA review',
                    },
                ],
                templates: [
                    {
                        id: 'tpl_1',
                        title: 'Dewatering pump check (rainy season)',
                        detail: 'Test the pump, clear the intake screen, log the runtime.',
                        domain: 'fm',
                        cycle: 'weekly',
                        createdAt: 1,
                    },
                ],
            };
        }
        if (args?.propertyId && !args.periodStarts) {
            queryCallCount += 1;
            if (queryCallCount >= 2) {
                // call #3 = the estate's operational contacts
                return [
                    {
                        id: 'c1',
                        name: 'Tunde Bakare',
                        role: 'fm',
                        phone: '08031234567',
                        whatsapp: '08031234567',
                        email: 'fm@estate.ng',
                        dutyHours: 'Mon–Sat, 8am–6pm · emergencies 24/7',
                        showInResidentDirectory: true,
                    },
                ];
            }
        }
        return {
            operatingModel: 'shared',
            logRetentionDays: 90,
            cadenceProgress: [
                {
                    key: 'weekly::Common-area & waste inspection',
                    cycle: 'weekly',
                    itemKey: 'Common-area & waste inspection',
                    doneAt: Date.now() - 3600_000,
                    doneBy: 'user_1',
                },
                {
                    key: 'weekly::Generator runtime & diesel/power reconciliation',
                    cycle: 'weekly',
                    itemKey: 'Generator runtime & diesel/power reconciliation',
                    doneAt: Date.now() - 3600_000,
                    doneBy: 'user_1',
                },
            ],
            updatedAt: Date.now(),
        };
    },
    useMutation: () => vi.fn(),
}));

describe('Estate Operations — visual harness', () => {
    it('renders the rebuilt page (real markup, mocked contexts)', async () => {
        queryCallCount = 0;
        const mod: any = await import('../../src/components/atrium/OperationsCadenceView');
        const View = mod.default;
        const html = renderToStaticMarkup(
            <div className="flex h-screen flex-col bg-slate-50 dark:bg-zinc-900">
                <View />
            </div>,
        );
        const outDir = join(tmpdir(), 'render');
        mkdirSync(outDir, { recursive: true });
        writeFileSync(
            join(outDir, 'ops-preview.html'),
            `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="./ops-preview.css">
</head><body class="bg-slate-50">${html}</body></html>`,
            'utf8',
        );
        // Structure assertions: the work is on the page, in order.
        const order = [
            html.indexOf('This week'),
            html.indexOf('This month'),
            html.indexOf('This quarter'),
            html.indexOf('This year'),
            html.indexOf('Who does what on this estate'),
        ];
        expect(order.every(i => i > 0)).toBe(true);
        expect(order).toEqual([...order].sort((a, b) => a - b));
        // 4 built-in weekly items + the custom template = 5; 2 ticked.
        expect(html).toContain('2 of 5 done');
        expect(html).toContain('Create task');
        expect(html).not.toContain('Who&#x27;s lens is this?');
        // §1.4: an open task removes the item from the due queue…
        expect(html).toContain('Task active');
        // …and the period window is stamped on the page itself.
        expect(html).toContain('Week of');
        // §1.1: the estate's own routine rides in the cadence, marked custom.
        expect(html).toContain('Dewatering pump check (rainy season)');
        expect(html).toContain('Custom</span>');
        expect(html).toContain('Custom checklist templates');
        // §2.2: the estate's role-holders, one tap to call or WhatsApp.
        expect(html).toContain('Your people on this estate');
        expect(html).toContain('Tunde Bakare');
        // The page opens on the work: no explainer card before the checklists.
        expect(html.indexOf('Show duties for')).toBeLessThan(html.indexOf('This week'));
    });
});
