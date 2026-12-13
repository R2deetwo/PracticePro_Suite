/**
 * pwaInstall suite — locks in the Add-to-Home-Screen prompt's pure logic:
 *
 *   - role-first variant resolution (residents and clients get their OWN
 *     portal cards — owner direction 2026-12-13 — regardless of what the
 *     owning firm runs; a Komplete firm's tenant is still a resident),
 *   - the exact owner-approved card titles (product-scoped for workspace
 *     users, portal-scoped for residents/clients),
 *   - honest copy: the shared subtitle promises one-tap access ONLY —
 *     there is no service worker, so offline claims are banned,
 *   - the 21-day "Not now" cooldown arithmetic,
 *   - every manifest referenced by a variant exists on disk and its
 *     icon files exist too (installability dies silently without icons).
 */
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import {
  INSTALL_COOLDOWN_MS,
  INSTALL_COPY,
  cooldownActive,
  resolveInstallVariant,
  classifyInstallPlatform,
  type InstallVariant,
} from "../../src/utils/pwaInstall";

const DAY = 24 * 60 * 60 * 1000;
const ROOT = join(__dirname, "..", "..");
const PUB = join(ROOT, "public");

describe("resolveInstallVariant — role first, then resolved product", () => {
  it("residents (Tenant role) get the resident portal card, whatever the firm runs", () => {
    expect(resolveInstallVariant("Tenant", "atrium", true)).toBe("resident-portal");
    expect(resolveInstallVariant("Tenant", "unified", true)).toBe("resident-portal");
    // Portal roles must NOT wait for the workspace product to resolve.
    expect(resolveInstallVariant("Tenant", undefined, false)).toBe("resident-portal");
  });

  it("clients (Client role) get the client portal card, whatever the firm runs", () => {
    expect(resolveInstallVariant("Client", "vega", true)).toBe("client-portal");
    expect(resolveInstallVariant("Client", "unified", true)).toBe("client-portal");
    expect(resolveInstallVariant("Client", undefined, false)).toBe("client-portal");
  });

  it("workspace users resolve off the product once it is resolved", () => {
    expect(resolveInstallVariant("Admin", "atrium", true)).toBe("atrium");
    expect(resolveInstallVariant("Lawyer", "vega", true)).toBe("vega");
    expect(resolveInstallVariant("Admin", "unified", true)).toBe("komplete");
  });

  it("legacy product aliases map to their canonical products", () => {
    expect(resolveInstallVariant("Admin", "property", true)).toBe("atrium");
    expect(resolveInstallVariant("Lawyer", "legal", true)).toBe("vega");
    expect(resolveInstallVariant("Admin", "komplete", true)).toBe("komplete");
  });

  it("never guesses during hydration: unresolved product → null for workspace users", () => {
    // ProductContext's provisional 'unified' default must not flash a
    // Komplete card at an Atrium user.
    expect(resolveInstallVariant("Admin", "unified", false)).toBeNull();
    expect(resolveInstallVariant("Lawyer", undefined, true)).toBeNull();
  });

  it("unknown roles and products suppress the card rather than guess", () => {
    expect(resolveInstallVariant(undefined, undefined, false)).toBeNull();
    expect(resolveInstallVariant("Pending", "atrium", true)).toBeNull();
    expect(resolveInstallVariant("Admin", "mystery", true)).toBeNull();
  });
});

describe("INSTALL_COPY — owner-approved, honest copy", () => {
  it("workspace titles name the exact product", () => {
    expect(INSTALL_COPY.atrium.title).toBe("Add PracticePro Atrium to Home Screen");
    expect(INSTALL_COPY.vega.title).toBe("Add PracticePro Vega to Home Screen");
    expect(INSTALL_COPY.komplete.title).toBe("Add PracticePro Komplete to Home Screen");
  });

  it("portal titles are portal-scoped (owner direction 2026-12-13)", () => {
    expect(INSTALL_COPY["resident-portal"].title).toBe("Add Resident Portal to Home Screen");
    expect(INSTALL_COPY["client-portal"].title).toBe("Add Client Portal to Home Screen");
  });

  it("every variant shares the one-tap subtitle — and it never claims offline", () => {
    for (const variant of Object.keys(INSTALL_COPY) as InstallVariant[]) {
      expect(INSTALL_COPY[variant].subtitle).toBe(
        "Quick one-tap access from your home screen or app drawer.",
      );
      // No service worker backs this app — offline claims would be lies.
      expect(INSTALL_COPY[variant].subtitle.toLowerCase()).not.toContain("offline");
    }
  });

  it("resident portal installs under the Atrium mark; client portal under the Vega mark", () => {
    expect(INSTALL_COPY["resident-portal"].manifestUrl).toBe(
      "/brand/atrium/manifest-resident.webmanifest",
    );
    expect(INSTALL_COPY["client-portal"].manifestUrl).toBe(
      "/brand/vega/manifest-client.webmanifest",
    );
  });
});

describe("cooldownActive — the 21-day 'Not now' window", () => {
  it("no dismissal on record → no cooldown", () => {
    expect(cooldownActive(Date.now(), null)).toBe(false);
  });

  it("a recent dismissal is inside the cooldown", () => {
    const now = Date.now();
    expect(cooldownActive(now, now - 2 * DAY)).toBe(true);
    expect(cooldownActive(now, now - INSTALL_COOLDOWN_MS + 1000)).toBe(true);
  });

  it("the cooldown expires after 21 days", () => {
    const now = Date.now();
    expect(cooldownActive(now, now - INSTALL_COOLDOWN_MS)).toBe(false);
    expect(cooldownActive(now, now - 22 * DAY)).toBe(false);
  });

  it("corrupted timestamps behave like a fresh start, not a permanent block", () => {
    expect(cooldownActive(Date.now(), Number.NaN)).toBe(false);
    expect(cooldownActive(Date.now(), Number.POSITIVE_INFINITY)).toBe(false);
  });
});

describe("classifyInstallPlatform — node (no DOM) baseline", () => {
  // In the node test environment there is no navigator/matchMedia, so the
  // WebKit probes return false: without a captured prompt the platform is
  // 'unsupported' (suppress cleanly), with one it is 'chromium'.
  it("no captured prompt and no WebKit → unsupported (never a dead button)", () => {
    expect(classifyInstallPlatform(false)).toBe("unsupported");
  });

  it("a captured beforeinstallprompt → chromium (native install UI)", () => {
    expect(classifyInstallPlatform(true)).toBe("chromium");
  });
});

describe("manifest assets — everything a variant advertises exists on disk", () => {
  const MANIFESTS = [
    "/manifest.webmanifest",
    "/brand/vega/manifest.webmanifest",
    "/brand/atrium/manifest.webmanifest",
    "/brand/komplete/manifest.webmanifest",
    "/brand/atrium/manifest-resident.webmanifest",
    "/brand/vega/manifest-client.webmanifest",
  ];

  it("every manifest referenced by a variant (plus the default) is committed", () => {
    for (const m of MANIFESTS) {
      expect(existsSync(join(PUB, m)), `missing ${m}`).toBe(true);
    }
  });

  it("every manifest: standalone display, a name, and 192/512 + maskable icons on disk", () => {
    for (const m of MANIFESTS) {
      const raw = readFileSync(join(PUB, m), "utf8");
      const json = JSON.parse(raw);
      expect(json.display, `${m} display`).toBe("standalone");
      expect(typeof json.name, `${m} name`).toBe("string");
      expect(json.start_url, `${m} start_url`).toBe("/");

      const sizes = new Set<string>();
      for (const icon of json.icons) {
        expect(existsSync(join(PUB, icon.src)), `${m} → missing icon ${icon.src}`).toBe(true);
        sizes.add(`${icon.sizes}:${icon.purpose ?? "any"}`);
      }
      expect(sizes.has("192x192:any"), `${m} 192 any`).toBe(true);
      expect(sizes.has("512x512:any"), `${m} 512 any`).toBe(true);
      expect(sizes.has("192x192:maskable"), `${m} 192 maskable`).toBe(true);
      expect(sizes.has("512x512:maskable"), `${m} 512 maskable`).toBe(true);
    }
  });

  it("the card mark images exist on disk", () => {
    for (const variant of Object.keys(INSTALL_COPY) as InstallVariant[]) {
      expect(existsSync(join(PUB, INSTALL_COPY[variant].markUrl)), `missing mark for ${variant}`).toBe(true);
    }
  });
});
