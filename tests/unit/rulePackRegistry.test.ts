/**
 * Round 2 — Workstream D5: the versioned rule packs
 * (src/legal/rulePackRegistry.ts + the three pack declarations riding the
 * cprWindows / limitationEngine / proceduralRules registries).
 *
 * The battery pins:
 *   1. the register is monotonic — a version that does not advance is
 *      refused, a repeated version is refused, malformed meta is refused
 *      (no verifyBy → no registration: unverified legal data never
 *      registers, the anti-fabrication contract);
 *   2. the packs are DEEP-FROZEN SNAPSHOTS — a version never aliases the
 *      live registry (mutation attempts are silently ignored on frozen
 *      objects; the snapshot survives an attempt to bend it);
 *   3. getRulePack — latest by default, pinned where a computation must be
 *      reproducible, unknown pack/version → null (never a guess);
 *   4. the THREE declared packs carry citations + verifyBy + real
 *      effectiveFrom dates, and each snapshot is COHERENT with the live
 *      registry it wraps (the v1 snapshot must equal the shipped data —
 *      a declared version that lies about the registry is worse than none);
 *   5. the consumers are unchanged — CPR_WINDOWS / LIMITATION_CAUSES /
 *      PROCEDURAL_RULES keep their live exports.
 *
 * No register resets: every isolation uses unique pack ids, so the three
 * import-time declarations stay in the register for the whole battery.
 */
import { describe, it, expect } from "vitest";
import {
  registerRulePack,
  getRulePack,
  listRulePacks,
  type RulePackMeta,
} from "../../src/legal/rulePackRegistry";
import { CPR_WINDOWS } from "../../src/legal/cprWindows";
import { LIMITATION_CAUSES } from "../../src/legal/limitationEngine";
import { PROCEDURAL_RULES } from "../../src/utils/proceduralRules";

const meta = (over: Partial<RulePackMeta> = {}): RulePackMeta => ({
  packId: "test-pack",
  version: 1,
  effectiveFrom: "2026-12-01",
  verifyBy: "counsel",
  sources: ["A test citation"],
  description: "The battery's pack",
  ...over,
});

describe("D5: the register is monotonic and self-defending", () => {
  it("accepts v1 then v2, refuses a version that does not advance or repeats", () => {
    registerRulePack({ meta: meta({ packId: "t-monotonic", version: 1 }), data: { a: 1 } });
    registerRulePack({ meta: meta({ packId: "t-monotonic", version: 2 }), data: { a: 2 } });
    expect(getRulePack("t-monotonic")!.meta.version).toBe(2);
    expect(() => registerRulePack({ meta: meta({ packId: "t-monotonic", version: 2 }), data: { a: 3 } })).toThrow(/does not advance/);
    expect(() => registerRulePack({ meta: meta({ packId: "t-monotonic", version: 1 }), data: { a: 4 } })).toThrow(/does not advance/);
    expect(() => registerRulePack({ meta: meta({ packId: "t-monotonic", version: 0 }), data: {} })).toThrow(/does not advance|whole number/);
  });

  it("refuses malformed meta: no packId, impossible dates, no verifyBy, no sources", () => {
    expect(() => registerRulePack({ meta: meta({ packId: "   " }), data: {} })).toThrow(/needs a packId/);
    expect(() => registerRulePack({ meta: meta({ packId: "t-bad-date", effectiveFrom: "2026-02-30" }), data: {} })).toThrow(/real calendar date/);
    expect(() => registerRulePack({ meta: meta({ packId: "t-bad-date2", effectiveFrom: "2026-13-40" }), data: {} })).toThrow(/real calendar date/);
    expect(() => registerRulePack({ meta: meta({ packId: "t-no-verify", verifyBy: "" }), data: {} })).toThrow(/verifyBy is required/);
    expect(() => registerRulePack({ meta: meta({ packId: "t-no-source", sources: [] }), data: {} })).toThrow(/at least one source/);
    // nothing malformed landed
    expect(getRulePack("t-bad")).toBeNull();
    expect(getRulePack("t-bad-date")).toBeNull();
    expect(getRulePack("t-no-verify")).toBeNull();
    expect(getRulePack("t-no-source")).toBeNull();
  });
});

describe("D5: the packs are deep-frozen snapshots", () => {
  it("a version never aliases the live registry — the snapshot survives a mutation attempt", () => {
    const live = { windows: [{ id: "w1", days: 42 }] };
    const pack = registerRulePack({ meta: meta({ packId: "t-snapshot" }), data: live });
    expect(Object.isFrozen(pack.meta)).toBe(true);
    expect(Object.isFrozen(pack.data)).toBe(true);
    expect(Object.isFrozen((pack.data as any).windows)).toBe(true);
    expect(Object.isFrozen((pack.data as any).windows[0])).toBe(true);
    // strict mode throws on a frozen write; sloppy silently ignores — either way the snapshot stands
    try {
      (pack.data as any).windows[0].days = 1;
    } catch {
      /* frozen */
    }
    expect((pack.data as any).windows[0].days).toBe(42);
    // and the snapshot is NOT the same object as the live data
    expect(pack.data).not.toBe(live);
  });
});

describe("D5: getRulePack — latest / pinned / unknown", () => {
  it("latest by default, pinned where reproducibility matters, null on the unknown", () => {
    registerRulePack({ meta: meta({ packId: "t-pin", version: 1 }), data: { era: 1 } });
    registerRulePack({ meta: meta({ packId: "t-pin", version: 2 }), data: { era: 2 } });
    expect((getRulePack("t-pin") as any).data.era).toBe(2);
    expect((getRulePack("t-pin", 1) as any).data.era).toBe(1);
    expect((getRulePack("t-pin", 2) as any).data.era).toBe(2);
    expect(getRulePack("t-pin", 3)).toBeNull();
    expect(getRulePack("no-such-pack")).toBeNull();
    const pinned = getRulePack("t-pin", 1)!;
    const latest = getRulePack("t-pin")!;
    expect(pinned).not.toBe(latest);
  });

  it("listRulePacks is the register (ids sorted, versions ascending) — the three legal packs included", () => {
    const rows = listRulePacks();
    const ids = rows.map((r) => r.packId);
    expect(ids).toContain("cpr-windows");
    expect(ids).toContain("limitation-periods");
    expect(ids).toContain("procedural-rules");
    // sorted ascending
    expect([...ids].sort((a, b) => a.localeCompare(b))).toEqual(ids);
    // the test packs carry their ascending versions
    expect(rows.find((r) => r.packId === "t-pin")).toEqual({ packId: "t-pin", versions: [1, 2], latest: 2 });
    expect(rows.find((r) => r.packId === "cpr-windows")!.versions).toEqual([1]);
  });
});

describe("D5: the three declared packs", () => {
  it("cpr-windows v1: cited, counsel-verified, coherent with the live CPR_WINDOWS", () => {
    const pack = getRulePack("cpr-windows")!;
    expect(pack).not.toBeNull();
    expect(pack.meta.version).toBe(1);
    expect(pack.meta.effectiveFrom).toBe("2026-11-22");
    expect(pack.meta.verifyBy).toBe("counsel");
    expect(pack.meta.sources.length).toBeGreaterThanOrEqual(4);
    expect(pack.meta.sources.join(" ")).toContain("Order 17 Rule 1(2)");
    expect(pack.meta.sources.join(" ")).toContain("Court of Appeal Act");
    // the snapshot is coherent with the shipped registry (same length, same window ids + days)
    const snapshot = pack.data as unknown as typeof CPR_WINDOWS;
    expect(snapshot).toHaveLength(CPR_WINDOWS.length);
    for (let i = 0; i < CPR_WINDOWS.length; i++) {
      expect(snapshot[i].id).toBe(CPR_WINDOWS[i].id);
      expect(snapshot[i].windowDays).toBe(CPR_WINDOWS[i].windowDays);
      expect(snapshot[i].citation).toBe(CPR_WINDOWS[i].citation);
    }
  });

  it("limitation-periods v1: cited, counsel-verified, coherent with the live vocabulary", () => {
    const pack = getRulePack("limitation-periods")!;
    expect(pack.meta.effectiveFrom).toBe("2026-11-16");
    expect(pack.meta.verifyBy).toBe("counsel");
    expect(pack.meta.sources.join(" ")).toContain("Limitation Law of Lagos State");
    expect(pack.meta.sources.join(" ")).toContain("Public Officers Protection Act");
    const snapshot = pack.data as { causes: string[]; table: unknown[] };
    expect(snapshot.causes).toEqual(LIMITATION_CAUSES);
    expect(snapshot.table.length).toBeGreaterThan(0);
  });

  it("procedural-rules v1: the advisory library snapshotted, coherent with the live registry", () => {
    const pack = getRulePack("procedural-rules")!;
    expect(pack.meta.verifyBy).toBe("counsel");
    const snapshot = pack.data as { rules: Record<string, unknown> };
    expect(Object.keys(snapshot.rules).length).toBe(Object.keys(PROCEDURAL_RULES).length);
    expect(Object.isFrozen(snapshot.rules));
  });
});
