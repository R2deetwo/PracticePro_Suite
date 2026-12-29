/**
 * helpSettingsLegal suite — the 2026-12-15 owner brief, Chunk 6 (+3b):
 * Help/Settings/Legal packaging for every new capability, the What's New
 * release entry, and the parameterized APK update endpoint.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

describe("Help Center packaging", () => {
  const help = read("src/components/HelpView.tsx");

  it("the product-scoped Help topics exist with the right scoping", () => {
    expect(help).toContain("{ id: 'notes-research',");
    expect(help).toContain("{ id: 'operations-cadence', propertyOnly: true,");
    expect(help).toContain("{ id: 'units-workflows', propertyOnly: true,");
    expect(help).toContain("{ id: 'pwa-updates-push',");
    expect(help).toContain("{ id: 'gate-log-retention', propertyOnly: true,");
    // 2026-12-22 documentation isolation: the cross-product comparison
    // article and the internal delivery-testing article are gone.
    expect(help).not.toContain("{ id: 'product-scope',");
    expect(help).not.toContain("{ id: 'comms-testing',");
    // Product boundaries hold in Help too: legal-only articles never surface
    // for pure Atrium and vice versa (existing filter, extended by the new
    // propertyOnly entries above).
    expect(help).toContain("!(s.propertyOnly && !hasPropertyFeatures)");
  });

  it("the visitor-access reference remains the LAST topic (owner brief)", () => {
    const ids = [...help.matchAll(/\{ id: '([a-z-]+)',/g)].map(m => m[1]);
    const lastDeclared = ids[ids.length - 1];
    expect(lastDeclared).toBe("security-architecture");
    // …and the retention topic sits directly before it.
    expect(ids[ids.length - 2]).toBe("gate-log-retention");
  });

  it("the articles carry the operative content (duties, retention)", () => {
    // 2026-12-16 (owner direction): the Operations article was rewritten in
    // plain words to match the rebuilt page (work first, reference collapsed).
    expect(help).toContain("no separate PM and FM pages");
    expect(help).toContain("Lagos State Tenancy Law 2011");
    expect(help).toContain("90 days by default");
    expect(help).toContain("never deletes or edits the estate's security log");
    expect(help).toContain('id="notes-research"');
    expect(help).toContain('id="operations-cadence"');
    expect(help).toContain('id="units-workflows"');
    expect(help).toContain('id="pwa-updates-push"');
    expect(help).toContain('id="gate-log-retention"');
  });
});

describe("Legal / Terms & Conditions packaging", () => {
  it("TermsOfService gains HSE, per-estate licensing, and product-scope clauses", () => {
    const terms = read("src/components/TermsOfService.tsx");
    expect(terms).toContain("24. Health, Safety &amp; Physical Security (HSE)");
    expect(terms).toContain("24.3 No replacement of statutory or emergency services");
    expect(terms).toContain("does not constitute professional safety, engineering, structural, electrical or fire-protection inspection");
    expect(terms).toContain("25. Multi-Estate &amp; Per-Estate Licensing");
    expect(terms).toContain("25.2 One estate, one license — no cross-estate stretching");
    expect(terms).toContain("26. Product Scope, Role Boundaries &amp; Platform Disclaimer");
    expect(terms).toContain("co-equal domain leads");
    expect(terms).toContain("audit-logged with actor, timestamp and estate scope");
  });

  it("PrivacyPolicy gains the retention window + resident-clearing boundary", () => {
    const privacy = read("src/components/PrivacyPolicy.tsx");
    expect(privacy).toContain("7.1 Security &amp; gatehouse log retention");
    expect(privacy).toContain("90 days</strong>");
    expect(privacy).toContain("between 30 and 180 days");
    expect(privacy).toContain("NDPA 2023");
    expect(privacy).toContain("7.2 Resident history clearing vs. the security audit chain");
    expect(privacy).toContain("view preference");
    expect(privacy).toContain("It never deletes or edits the estate's");
  });
});

describe("Updates: What's New + the release endpoint", () => {
  it("the release carries a What's New entry (both products)", () => {
    const wn = read("src/components/WhatsNew.tsx");
    expect(wn).toContain("id: 'v1.23.0'");
    expect(wn).toContain("date: '2026-12-15'");
    expect(wn).toContain("Estate Operations, Calm Lists & A Stable Install Identity");
    // Both products get bullets (productScope vega + atrium present).
    expect(wn).toMatch(/label: 'Notes That Behave'[\s\S]*?productScope: 'vega'/);
    expect(wn).toMatch(/label: 'Estate Operations \(PM · FM · CSO\)'/);
  });

  it("the APK check reads a named production release endpoint (web+APK)", () => {
    const hook = read("src/hooks/useApkVersionCheck.ts");
    expect(hook).toContain("const VERSION_CHECK_ENDPOINT = 'https://practice-pro-suite.vercel.app/version.json';");
    expect(hook).toContain("${VERSION_CHECK_ENDPOINT}?_=${Date.now()}");
    // Never window.location.origin — releases always come from production.
    expect(hook).not.toMatch(/window\.location\.origin[\s\S]{0,120}version\.json/);
  });
});
