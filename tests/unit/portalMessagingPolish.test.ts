import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

/**
 * Post-Round-6 polish round (owner spec 2026-12-16) — source-scan pins for
 * the Assign-Users picker, the Court Orders dark contrast, the Client
 * Portal fixes and the messaging/ticket round. Pure reads + pins, so the
 * round's rules cannot regress silently.
 */
const read = (rel: string): string => readFileSync(resolve(__dirname, '../..', rel), 'utf8');

describe('§1 — Assign Users / Assign Team: the picker is never an empty bar', () => {
  it('lists every firm member (TaskForm\u2019s rule), not only Lawyer/Paralegal roles', () => {
    const form = read('src/components/forms/AssignUsersForm.tsx');
    expect(form).toContain("u.role !== UserRole.Client");
    expect(form).toContain("u.role !== UserRole.Tenant");
    expect(form).toContain("u.role !== UserRole.Pending");
    expect(form).toContain("u.role !== UserRole.ExternalCounsel");
    expect(form).not.toContain("u.role === UserRole.Lawyer || u.role === UserRole.Paralegal");
  });

  it('shows an honest empty state instead of a silent blank bar', () => {
    const form = read('src/components/forms/AssignUsersForm.tsx');
    expect(form).toContain('No assignable team members');
  });

  it('supports removing ALL assignments (saving an empty selection is legal)', () => {
    const form = read('src/components/forms/AssignUsersForm.tsx');
    expect(form).not.toContain("addToast('At least one user must be assigned.");
    expect(form).toContain('saving removes all assignments');
  });

  it('labels every member role accurately (skin-aware), never "Paralegal" for an Admin', () => {
    const form = read('src/components/forms/AssignUsersForm.tsx');
    expect(form).toContain("case UserRole.Admin: return isProperty ? 'Portfolio Manager' : 'Admin'");
    expect(form).toContain("case UserRole.Founder: return isProperty ? 'Owner' : 'Founder'");
  });
});

describe('§2 — Applications & Orders: legible in dark and OLED', () => {
  it('every semantic token on the cards is paired with an explicit dark utility', () => {
    const orders = read('src/components/details/CourtOrdersCard.tsx');
    const applications = read('src/components/details/ApplicationsCard.tsx');
    const unpaired = (src: string) => {
      const re = /className=(?:"([^"]*)"|\{`([^`]*)`\})/g;
      const bad: string[] = [];
      let m: RegExpExecArray | null;
      while ((m = re.exec(src))) {
        const cls = m[1] ?? m[2] ?? '';
        if (/text-(strong|body|subtle)\b/.test(cls) && !cls.includes('dark:')) bad.push(cls);
      }
      return bad;
    };
    expect(unpaired(orders)).toEqual([]);
    expect(unpaired(applications)).toEqual([]);
  });

  it('the dark pairs resolve bright on the OLED ramp (zinc-100/300, not zinc-500)', () => {
    const orders = read('src/components/details/CourtOrdersCard.tsx');
    expect(orders).toContain('text-strong dark:text-zinc-100');
    expect(orders).toContain('text-body dark:text-zinc-300');
    expect(orders).not.toContain('dark:text-zinc-500');
  });
});

describe('§8 — Client Portal', () => {
  it('the boundary guard lets the client portal\u2019s own matter detail through (no splash/reload loop)', () => {
    const app = read('src/components/App.tsx');
    expect(app).toContain('isClientPortalMatterDetail');
    expect(app).toContain('currentUser.role === UserRole.Client && /^\\/matters\\/[^/]+$/.test(location.pathname)');
  });

  it('portal matters resolve the assigned team\u2019s NAMES server-side (no firm-name ×3)', () => {
    const portals = read('convex/portals.ts');
    expect(portals).toContain('assignedUserNames');
    const dashboard = read('src/components/client/ClientDashboard.tsx');
    expect(dashboard).toContain('matter.assignedUserNames');
    expect(dashboard).toContain("unique.length > 0 ? [teamFallback] : []");
  });

  it('adjourned dates render DD/MM/YYYY, never raw ISO', () => {
    const dashboard = read('src/components/client/ClientDashboard.tsx');
    expect(dashboard).toContain('const formatDDMMYYYY =');
    expect(dashboard).toContain('`Adjourned: ${formatDDMMYYYY(matter.nextAdjournedDate)}`');
  });

  it('recent activity is deduplicated and grouped by matter', () => {
    const dashboard = read('src/components/client/ClientDashboard.tsx');
    expect(dashboard).toContain('const dedupedActivity =');
    expect(dashboard).toContain('const activityGroups =');
  });

  it('the T&C card shows ONE acceptance statement and opens the actual document in-app', () => {
    const dashboard = read('src/components/client/ClientDashboard.tsx');
    expect(dashboard).toContain("navigateTo('portalTermsOfUse' as any)");
    expect(dashboard).toContain('View\n');
  });

  it('client uploads carry the uploader\u2019s id — visible to the client afterwards', () => {
    const matters = read('src/hooks/useMatters.ts');
    expect(matters).toContain("uploadedBy: currentUser?.id || ''");
    expect(matters).not.toContain("uploadedBy: 'Client'");
  });

  it('client invites are signed by the FIRM — estate names never bleed into legal invites', () => {
    const portals = read('convex/portals.ts');
    expect(portals).toContain('args.portalType === "client"\n        ? (brandingCtx?.firmName || "your legal team")');
    expect(portals).toContain('existing.portalType === "client"\n        ? (brandingCtx?.firmName || "your legal team")');
  });
});

describe('§9 — Messaging, tickets & notifications', () => {
  it('the mobile ticket reply composer: icon-only Vox trigger, no touch-device Enter hint', () => {
    const reply = read('src/components/messaging/InlineTicketReply.tsx');
    expect(reply).toContain('iconOnly');
    expect(reply).toContain('pointer: coarse');
    expect(reply).toContain('sendOnEnter={!isTouchDevice}');
    expect(reply).toContain('{!isTouchDevice && (');
  });

  it('ticket status/assignment live behind a clean … menu with the logical flow', () => {
    const view = read('src/components/MessagesView.tsx');
    expect(view).toContain('const TicketActionsMenu');
    expect(view).toContain("value: 'open', label: 'Received'");
    expect(view).toContain("value: 'in_progress', label: 'In Progress'");
    expect(view).toContain("value: 'resolved', label: 'Addressed'");
    expect(view).toContain("value: 'closed', label: 'Closed'");
    expect(view).toContain('aria-label="Ticket actions — status and assignment"');
    expect(view).not.toContain('<option value="open">🟡 Received</option>');
  });

  it('a notification tap fast-forwards any splash in flight and drains the parked payload', () => {
    const app = read('src/components/App.tsx');
    expect(app).toContain('__ppPendingNavigate');
    expect(app).toContain("setFlowState((prev) => (prev === 'splash' ? 'app' : prev))");
    const push = read('src/hooks/usePushNotifications.ts');
    expect(push).toContain('__ppPendingNavigate = detail');
  });

  it('EVERY ticket status change reaches the recipient (not only resolution-carrying ones)', () => {
    const portals = read('convex/portals.ts');
    expect(portals).toContain('// ── §9.3 (post-polish round 2026-12-16): the resident hears about EVERY');
    expect(portals).toContain('// ── §9.3: the client hears about EVERY status change');
    expect(portals).not.toContain('if (updates.resolution) {\n      const ticket: any = await ctx.db.get(ticketId);');
    expect(portals).not.toContain('if (updates.resolution) {\n      const req: any = await ctx.db.get(requestId);');
  });
});
