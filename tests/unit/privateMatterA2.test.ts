/**
 * Round 1 — Workstream A2 regression suite: private-matter visibility
 * enforced at every audited read site.
 *
 * A2 wired convex/matterVisibility.ts (A1) into the read surfaces the A0
 * audit enumerated. These source-contract tests pin the enforcement so a
 * refactor cannot silently remove it: every named site must carry its
 * scope load + filter. The per-row rule itself (canSee/filterByMatter/
 * filterByMatterRefs/loadVisibilityForAliases incl. fail-closed) is
 * behaviour-tested in tests/unit/matterVisibility.test.ts.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";

const read = (p: string) => readFileSync(p, "utf8");
const myFunctions = read("convex/myFunctions.ts");
const search = read("convex/search.ts");
const conflict = read("convex/conflictCheck.ts");
const voiceInternal = read("convex/voiceCaptureInternal.ts");
const voiceCapture = read("convex/voiceCapture.ts");
const voxInternal = read("convex/voxSessionsInternal.ts");
const voxSessions = read("convex/voxSessions.ts");
const proactive = read("convex/proactive.ts");
const founder = read("convex/founderMetrics.ts");
const dialog = read("src/components/modals/ConflictReviewDialog.tsx");

describe("A2: getFirmMetadata filters through the caller's scope", () => {
  it("loads the staff caller's visibility scope", () => {
    expect(myFunctions).toContain(
      "const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail, firmId });"
    );
    expect(myFunctions).toContain("const scope = await loadVisibility(ctx, caller, firmId);");
  });

  it("filters matters + tasks + events + invoices + properties + contacts", () => {
    // A3 threaded the probe through the same chains: matters reads
    // probeAndCap("matters", rows).filter(canSee)… — the privacy filter
    // still gates every row before projection.
    expect(myFunctions).toContain('probeAndCap("matters", rows)\n          .filter((m: any) => scope.canSee(m))');
    expect(myFunctions).toContain(
      'filterByMatterRefs(probeAndCap("contacts", rows), scope, (c: any) => [...(Array.isArray(c.matterIds) ? c.matterIds : []), c.matterId])'
    );
    expect(myFunctions).toContain('filterByMatter(probeAndCap("properties", rows), scope, (p: any) => p.matterId)');
    expect(myFunctions).toContain('filterByMatter(probeAndCap("tasks", rows), scope, (t: any) => t.matterId)');
    expect(myFunctions).toContain('filterByMatter(probeAndCap("events", rows), scope, (e: any) => e.matterId)');
    expect(myFunctions).toContain(
      'filterByMatter(probeAndCap("invoices", rows), scope, (i: any) => i.matterId || (i.matter && typeof i.matter === "object" ? i.matter.id : null))'
    );
  });
});

describe("A2: getFirmData filters the full-state payload", () => {
  it("loads the firm user's scope for the target firm", () => {
    expect(myFunctions).toContain("const scope = await loadVisibility(ctx, authUser, targetFirmId);");
  });

  it("filters matters by canSee and every linked table via filterByMatter", () => {
    expect(myFunctions).toContain("(mattersOut as any[] || []).filter((m: any) => scope.canSee(m))");
    for (const t of ["tasks", "events", "timeEntries", "expenses", "noteNotebooks", "notePages", "researchNotebooks", "chatConversations", "clientMessages", "properties", "externalCounselInvites"]) {
      expect(myFunctions).toContain(`fetchByFirm("${t}")`);
    }
    expect(myFunctions).toContain("filterByMatter(documents || [], scope, docMatterRef)");
    expect(myFunctions).toContain("filterByMatter(invoices || [], scope, invoiceMatterRef)");
  });

  it("returns the filtered arrays (not the raw fetches)", () => {
    expect(myFunctions).toContain("matters: fMatters,");
    expect(myFunctions).toContain("contacts: fContacts,");
    expect(myFunctions).toContain("tasks: fTasks,");
    expect(myFunctions).toContain("noteNotebooks: fNoteNotebooks,");
    // PRACTICE NOTES REBUILD (2026-12-17): notePages leave getFirmData
    // filtered through a stronger rule than the matter scope — pages inside
    // a PRIVATE notebook are visible to the owner only (server-enforced,
    // matching what the legacy UI used to filter client-side), and the new
    // noteSections layer inherits the same private-notebook rule.
    expect(myFunctions).toContain(
      "notePages: (lightNotePages || []).filter((p: any) => {"
    );
    expect(myFunctions).toContain(
      "noteSections: (noteSections || []).filter((s: any) => {"
    );
    expect(myFunctions).toContain("properties: fProperties,");
    expect(myFunctions).toContain("chatConversations: fChatConversations,");
    expect(myFunctions).toContain("clientMessages: fClientMessages,");
    expect(myFunctions).toContain("events: fEvents,");
    expect(myFunctions).toContain("invoices: fInvoices,");
    expect(myFunctions).toContain("timeEntries: fTimeEntries,");
    expect(myFunctions).toContain("expenses: fExpenses,");
    expect(myFunctions).toContain("externalCounselInvites: fExternalCounselInvites,");
  });
});

describe("A2: searchAll filters private matters + linked rows", () => {
  it("loads the scope from the authenticated firm user", () => {
    expect(search).toContain("const scope = await loadVisibility(ctx, auth.user, firmId);");
  });

  it("drops hidden matters before the title/suit merge and filters linked rows", () => {
    expect(search).toContain(
      "for (const m of [...mattersByTitle, ...mattersBySuit].filter((m: any) => scope.canSee(m)))"
    );
    expect(search).toContain("filterByMatterRefs(contacts, scope,");
    expect(search).toContain("filterByMatter(documents, scope,");
    expect(search).toContain("filterByMatter(tasks, scope, (t: any) => t.matterId)");
    expect(search).toContain("filterByMatter(properties, scope, (p: any) => p.matterId)");
  });
});

describe("A2: screenForConflicts returns the restricted stub", () => {
  it("loads the caller's scope and defines the exact advisory message", () => {
    expect(conflict).toContain("const scope = await loadVisibility(ctx, auth.user, auth.firmId);");
    expect(conflict).toContain(
      'const RESTRICTED_MESSAGE =\n      "Possible conflict on a restricted matter. Speak to the responsible lawyer.";'
    );
  });

  it("hidden matters collapse to the stub; visible ones push the real row", () => {
    expect(conflict).toContain("const matterVisible = scope.canSee(m);");
    expect(conflict).toContain("pushRestricted(input);");
    expect(conflict).toContain("restricted: true,");
    // the stub leaks nothing: empty id + empty matchedValue + fixed name
    const stub = conflict.slice(conflict.indexOf("const pushRestricted"));
    expect(stub.slice(0, 700)).toContain('id: ""');
    expect(stub.slice(0, 700)).toContain('matchedValue: ""');
    expect(stub.slice(0, 700)).toContain('name: "Restricted matter"');
  });

  it("the frontend renders restricted rows distinctly (non-interactive)", () => {
    expect(dialog).toContain("restricted?: boolean;");
    expect(dialog).toContain("Restricted — only the assigned lawyers can open the underlying matter.");
    expect(dialog).toContain("m.restricted ? 'restricted' : m.strength");
  });
});

describe("A2: getGettingStartedChecklist is fail-closed (no caller)", () => {
  it("private matters never satisfy onboarding checks", () => {
    expect(myFunctions).toContain("const publicMatters = allMatters.filter((m: any) => !m.isPrivate);");
    expect(myFunctions).toContain("hasMatter: publicMatters.length > 0,");
    expect(myFunctions).toContain("const publicCourtEvents = allCourtEvents.filter(");
    expect(myFunctions).toContain("firstMatterId: publicMatters.length > 0");
  });
});

describe("A2: voice/vox context builders enforce fail-closed visibility", () => {
  it("internal list helpers take callerAliases and default to fail-closed", () => {
    const helpers = [
      "listFirmMattersInternal",
      "listFirmContactsInternal",
      "listFirmNotePagesInternal",
      "listFirmEventsInternal",
      "listFirmPropertiesInternal",
      "listFirmOpenTasksInternal",
    ];
    for (const h of helpers) {
      expect(voiceInternal).toContain(`export const ${h} = internalQuery({`);
    }
    // fail-closed default: no aliases -> empty set -> all private hidden
    const matches = voiceInternal.match(/args\.callerAliases \|\| \[\]/g) || [];
    expect(matches.length).toBeGreaterThanOrEqual(6);
    expect(voxInternal).toContain(
      "export const listFirmMattersForVoxInternal = internalQuery({"
    );
    expect(voxInternal).toContain("loadVisibilityForAliases(ctx, args.callerAliases || [], args.firmId)");
  });

  it("every in-flight caller passes the session caller's aliases", () => {
    // voiceCapture: the directory-gather block declares callerAliases once
    // and threads it through 4 calls; speaker-reconcile + quick-ask sites
    // inline their own alias arrays (5 total occurrences).
    const voiceAliases = (voiceCapture.match(/\[\.\.\.callerIdAliases\(auth\.user\)\]/g) || []).length;
    expect(voiceAliases).toBe(5);
    const voxAliases = (voxSessions.match(/callerAliases: \[\.\.\.callerIdAliases\(auth\.user\)\]/g) || []).length;
    expect(voxAliases).toBe(3);
  });

  it("voice capture reads drop captures linked to hidden matters", () => {
    expect(voiceCapture).toContain(
      "const scope = await loadVisibility(ctx, auth.user, auth.firmId);"
    );
    expect(voiceCapture).toContain("filterByMatter([row], scope, (r: any) => r.matterId)");
    expect(voiceCapture).toContain("filterByMatter(rows, scope, (r: any) => r.matterId)");
  });
});

describe("A2: reminder recipient restriction (crons)", () => {
  it("sendEventReminders restricts private-matter event recipients to assignedUsers", () => {
    expect(proactive).toContain("if (matterRow && matterRow.isPrivate) {");
    expect(proactive).toContain(
      "const restricted = assignedUsers.filter((a) => matterAssignees.has(String(a)));"
    );
    expect(proactive).toContain("if (restricted.length === 0) continue;");
    expect(proactive).toContain("assignedUsers = restricted;");
  });

  it("sendCourtReminders team leg already notifies only matter assignedUsers", () => {
    // Only matter assignedUsers are notified by sendCourtReminders
    expect(proactive).toContain("(matter as any).assignedUsers");
  });
});

describe("A2: founder aggregates exclude private matters", () => {
  it("all four founder read sites filter !m.isPrivate", () => {
    const filters = (founder.match(/\(mattersAll as any\[\]\)\.filter\(\(m: any\) => !m\.isPrivate\)/g) || []).length;
    expect(filters).toBe(4);
  });
});

describe("A2: backups stay whole (documented decision)", () => {
  it("runBackup keeps ALL_TABLES durability export — no row filtering", () => {
    const backups = read("convex/backups.ts");
    expect(backups).toContain("ALL_TABLES");
    expect(backups).not.toContain("isPrivate");
    // and the decision is recorded in the audit doc
    const audit = read("docs/audit/private-matters.md");
    expect(audit).toContain("backups.runBackup`: a data-durability artifact");
    expect(audit).toContain("Filtering would drop private matters from restores");
  });
});
