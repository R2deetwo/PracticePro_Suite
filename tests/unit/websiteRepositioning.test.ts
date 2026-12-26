/**
 * Website-repositioning regression suite — W0–W11.
 *
 * Pins the PracticePro Systems brand architecture on the public website
 * (docs/brand-architecture.md), the same way corporateIdentity.test.ts pins
 * it in the legal documents:
 *
 *   - Company:  PracticePro Systems Limited ("PracticePro")
 *   - Products: Vega (legal), Atrium (property), Komplete (the bundle) —
 *               R47 (owner direction): the products speak their own
 *               names; PracticePro is the BUILDER ("built by
 *               PracticePro"), not a prefix on the product names
 *   - Client commissions: Kozy Care (live at kozycare.ng)
 *   - W6 (2026-10-07, owner direction): the root page is the company's full
 *     corporate home — it sells the BUILDER (what we do, what we've built,
 *     how we work, how to reach us), not just the product picker. The
 *     company-and-location eyebrow is retired from the top of the page.
 *   - W7 (2026-10-07, owner direction): the wow site — a cinematic dark hero
 *     with a WebGL morphing brand orb, and a portfolio showroom where every
 *     project carries REAL SCREENS from the live systems plus its stack and
 *     what's inside. Positioning broadened: “we build systems” — Lagos is
 *     where we work from, not a limit on where we work.
 *   - W8 (2026-10-08, owner direction): structured fluidity — the blob becomes
 *     a system: a morphing crystal lattice with wireframe, nodes, rings and a
 *     constellation network. Sections melt into one another through liquid
 *     seams, the nav carries a fluid pill, and auth (Log In / Start Free
 *     Trial) lives with the products, not on the company page. Alpha 3D
 *     (the W7 orb) is preserved at git tag `alpha-3d` for rollback.
 *   - W9 (2026-10-08, owner direction): the living page — the logo assembles
 *     in 3D where “What can we build for you?” lands and its squares ride
 *     down the rest of the page; the process section walks itself step by
 *     step; text settles in softly; the seams reshape as you scroll; a
 *     workflow & notification capability joins the services; and “Preview
 *     the system” becomes an interactive guided tour (clearly-labeled demo
 *     data) with the real screens alongside.
 *   - Honest marketing (P8): no fabricated testimonial personas, no
 *     fabricated structured-data ratings, and the tour is labeled demo data.
 *   - W10 (2026-10-08, owner direction): the mark becomes the system — the
 *     intact logo in a box; the streak-squares layer retired; SVG wave
 *     seams; the preview is REAL CAPTURES ONLY (demo data is fine, mocked-up
 *     UI is not).
 *   - W11 (2026-10-08, owner direction): the interiors go real — Kozy Care's
 *     signed-in ordering flow, portal with a live order, invoice, membership
 *     states and admin console, all captured from the live product; plus
 *     Woosh, our own free temporary-email tool (live at woosh.dpdns.org),
 *     joins the portfolio with its API story.
 *   - W12 (2026-10-08, owner direction): the breaking-apart of the logo is
 *     RETIRED FOR GOOD — the mark is never disassembled. (Superseded below.)
 *   - W13 (2026-10-08, owner direction): the mark LEAVES the What-we-do
 *     section entirely — no box, no traces (the full-page trace overlay
 *     drew its lines over the section's headings; that class of bug is now
 *     structurally impossible). In its place: a real three.js rendering —
 *     the system core, seven glass modules orbiting a faceted engine, one
 *     per capability — drawn strictly INSIDE its own canvas.
 *   - W14 (2026-10-08, owner direction): navigation truth (the logo and the
 *     Products menu move the URL — /, /vega, /atrium — like every visitor
 *     expects); the hero orb ZIPS a point toward the pointer with a damped
 *     wave and an opposite-side echo; the What-we-do shapes MORPH (cubes
 *     melt into pyramids, prisms, octahedra) and DESCEND into the capability
 *     cards on scroll, each card receiving its own wireframe shape; the
 *     caption jargon "Seven modules. One system." becomes the owner's own
 *     "Making your systems one."; the hero stops selling the product
 *     catalogue; and a new "Sound familiar?" section mirrors the visitor's
 *     daily friction first, because people who need a system don't know
 *     they want one yet.
 *   - 2026-11-23 (owner direction): the hub FOOTER's "Products & Work"
 *     column is retired ("get rid of the products and work section. i
 *     think it is a little too much") — the Our-work section stays as the
 *     one showcase; product links live in the nav's Products dropdown and
 *     the portfolio cards' Explore CTAs.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const repoRoot = join(__dirname, "..", "..");
const read = (...p: string[]) => readFileSync(join(repoRoot, ...p), "utf-8");
const landing = read("src", "components", "LandingPage.tsx");
// P0 sites split: the three surfaces moved out of LandingPage.tsx into
// src/sites/{hub,vega,atrium}. The hub branch is now three files (the
// moved sections, the shell, the composition); `hub` is their union —
// the faithful equivalent of the old single-file hub branch.
// P1: HubSections.tsx was replaced by per-section files.
const hubHeroSection = read("src", "sites", "hub", "sections", "HeroSection.tsx");
const hubMarquee = read("src", "sites", "hub", "sections", "MarqueeSection.tsx");
const hubPainMirror = ""; // R40: PainMirrorSection retired by owner direction
const hubWhatWeDo = read("src", "sites", "hub", "sections", "WhatWeDoSection.tsx");
const hubWork = read("src", "sites", "hub", "sections", "OurWorkSection.tsx");
const hubHowWeWork = read("src", "sites", "hub", "sections", "HowWeWorkSection.tsx");
const hubAbout = read("src", "sites", "hub", "sections", "AboutSection.tsx");
const hubFinalCTA = read("src", "sites", "hub", "sections", "HubFinalCTASection.tsx");
const hubShell = read("src", "sites", "hub", "HubShell.tsx");
const hubIndex = read("src", "sites", "hub", "index.tsx");
const hubHooks = read("src", "sites", "hub", "hooks.ts");
const hubScenes = read("src", "sites", "hub", "scenes", "SystemCoreScene.tsx");
const hub = [hubShell, hubIndex, hubHooks, hubScenes, hubHeroSection, hubMarquee,
  hubPainMirror, hubWhatWeDo, hubWork, hubHowWeWork, hubAbout, hubFinalCTA].join("\n");
const vegaSite = read("src", "sites", "vega", "index.tsx");
const vegaShell = read("src", "sites", "vega", "VegaShell.tsx");
const atriumSite = read("src", "sites", "atrium", "index.tsx");
const atriumShell = read("src", "sites", "atrium", "AtriumShell.tsx");
const productPages = vegaSite + "\n" + vegaShell + "\n" + atriumSite + "\n" + atriumShell;
const sharedChrome = read("src", "sites", "shared", "useSiteChrome.ts");
const surfaces = landing + "\n" + hub + "\n" + productPages;
const index = read("index.html");
const appIndex = read("src", "components", "App.tsx");
const tour = read("src", "components", "marketing", "SystemTour.tsx");
const css = read("src", "index.css");
// Vega Pass A — the page-specific rebuild files under marketing/vega/.
const vegaHero = read("src", "sites", "vega", "sections", "VegaHero.tsx");
// R56: the ALOA content folded into VegaWhyNigeria; the credentials into
// VegaTrust; the FAQ into VegaPricing. The vars keep their names so the
// pin blocks below read as the same subjects.
const vegaAIDrafting = read("src", "sites", "vega", "sections", "VegaWhyNigeria.tsx");
const vegaSuite = read("src", "sites", "vega", "sections", "VegaSuite.tsx");
const vegaProcedure = ""; // R40: VegaProcedure retired (page simplified)
const vegaCredentials = read("src", "sites", "vega", "sections", "VegaTrust.tsx");
const vegaFAQ = read("src", "sites", "vega", "sections", "VegaPricing.tsx");
const vegaFinalCTA = read("src", "sites", "vega", "sections", "VegaFinalCTA.tsx");
const atriumStats = read("src", "sites", "atrium", "sections", "AtriumStats.tsx");
const atriumFeatures = read("src", "sites", "atrium", "sections", "AtriumFeatures.tsx");
const atriumTrust = read("src", "sites", "atrium", "sections", "AtriumTrust.tsx");
const atriumAI = read("src", "sites", "atrium", "sections", "AtriumAI.tsx");
const atriumHowItWorks = read("src", "sites", "atrium", "sections", "AtriumHowItWorks.tsx");
const atriumWhyRunOn = read("src", "sites", "atrium", "sections", "AtriumWhyRunOn.tsx");
const atriumFAQ = read("src", "sites", "atrium", "sections", "AtriumFAQ.tsx");
const atriumFinalCTA = read("src", "sites", "atrium", "sections", "AtriumFinalCTA.tsx");
const atriumEstate = read("src", "sites", "atrium", "sections", "AtriumEstate.tsx");
const estatePhone = read("src", "sites", "atrium", "sections", "estate", "EstatePhoneExplorer.tsx");
const vegaSiteConfig = read("src", "sites", "vega", "siteConfig.ts");
const vegaHotspots = read("src", "sites", "vega", "sections", "DashboardHotspots.tsx");
const seoSource = read("src", "utils", "seo.ts");

describe("W6/W7 — the root page is the company's corporate home", () => {
  it("the hero sells what the company does, value-first", () => {
    // R42→R46: the hero copy is the owner-supplied brief; the visual is
    // the ambient workspace photograph, STOPPED (R46: "you can use the
    // same image but stop it from moving about and being creepy").
    // 2026-12-12 taste pass: the closing phrase carries the Atrium-style
    // emphasis span (mint on the navy ground) — the copy itself is
    // unchanged, so the guard asserts both fragments.
    expect(hub).toContain("We design, build, and run");
    expect(hub).toContain("custom business solutions.");
    // 2026-12-12 (the declutter brief, owner direction): the
    // "End-to-End Digital Infrastructure" label above the headline is
    // RETIRED — "remove that legacy boilerplate feel."
    expect(hub).not.toContain("End-to-End Digital Infrastructure");
    expect(hub).toContain("we build and manage the complete digital foundation");
    expect(hub).not.toContain("We build business software in Lagos");
    // The hero CTAs.
    expect(hub).toContain("Talk to Us");
    expect(hub).toContain("See what we&apos;ve built");
    // R45: no hero WebGL scene at all — the network (and its file) is
    // retired with the owner's verdict; the orb and diorama stay gone.
    expect(hub).not.toContain("NetworkScene");
    expect(hub).not.toContain("MorphScene");
    expect(hub).not.toContain("ScalingNoun");
    expect(hub).not.toContain("SCALE_NOUNS");
    // The system core (What we do) keeps its scene; the Phase C diorama
    // (HubScene) is retired with the owner's verdict.
    expect(hub).toContain("SystemCoreScene");
    expect(hub).not.toContain("HubScene");
  });

  it("W17 — the page decorates in the brand's green, not amber (owner: “quite a cry from my colors”)", () => {
    // Gradient type: mint → emerald → green, never amber-led. W18: the
    // ramp is painted per span — “scale your” wears mint → emerald, the
    // cycling noun wears emerald → green (see the W18 test below).
    // P1: the gradient headline is retired with the scaling noun; the
    // amber ban stays forever.
    expect(hub).not.toContain("#F59E0B");
    // The clouds/aurora glows are green.
    expect(hub).not.toContain("bg-amber-500/10 blur-[110px]");
    expect(hub).not.toContain("bg-amber-500/[0.07]");
    expect(hub).not.toContain("bg-amber-400/70");
    // hub-restore: the scenes are back; their colour contracts are the
    // W17+ green era (mint ignition, emerald fresnel) — never amber.
    // The hero's structural fallback cloud is mint too.
    expect(css).not.toContain("rgba(217, 119, 6, 0.15)");
    expect(css).not.toContain("linear-gradient(135deg, #F59E0B, #16A34A)");
    // Vega keeps its amber PRODUCT identity (product coding, not page
    // decoration) — that contract is untouched.
    expect(css).toContain("--color-amber: #D97706");
  });

  it("the hub positions the company broadly — we build systems, not 'a Lagos software company' (W7)", () => {
    // R42's eyebrow tag was retired by the 2026-12-12 declutter brief
    // (see the hero test); the body copy carries the systems message.
    expect(hub).not.toContain("End-to-End Digital Infrastructure");
    // R28: the Lagos line is retired with the Vega/Atrium enumeration —
    // the sub-copy now reads "software and custom systems for businesses
    // like yours" with no city and no product list. ("Built in Lagos."
    // legitimately remains in the About section — the pin targets the
    // hero, not the whole page.)
    expect(hubHeroSection).not.toContain("in Lagos");
    expect(hub).not.toContain("is a Lagos software company");
  });

  it("the company-and-location eyebrow is retired from the top of the page", () => {
    expect(hub).not.toContain("PracticePro Systems · Lagos, Nigeria");
  });

  it("the corporate nav walks the company sections", () => {
    expect(hub).toContain("Products");
    expect(hub).toContain("Work");
    expect(hub).toContain("How we work");
    expect(hub).toContain("About");
  });

  it("the services section presents builder capabilities", () => {
    // hub-restore: the W18 bento card grid + iso shapes are back; C4 moved
    // the card titles to customer outcomes (see the Phase C test above).
    expect(hub).toContain("WHAT_WE_DO");
    expect(hub).toContain("Software shaped around how your business already runs");
    expect(hub).toContain("Your tools, wired into one workflow");
    expect(hub).toContain("Money recorded the moment it lands");
    expect(hub).toContain("Your system stays up and your data stays yours");
  });

  it("the engagement process is presented", () => {
    expect(hub).toContain("HOW_WE_WORK");
    expect(hub).toContain("From first conversation to a system you scale with");
    expect(hub).toContain("Understand your operations");
    expect(hub).toContain("Launch, train & run with you");
  });

  it("the about section grounds the company in Lagos honestly", () => {
    expect(hub).toContain("Run in production.");
    expect(hub).toContain(
      "PracticePro Systems is a software company based in Lagos, Nigeria."
    );
  });
});

describe("W6 — the portfolio: products + client commissions", () => {
  it("presents the systems the company has built", () => {
    expect(hub).toContain("OUR_WORK");
    expect(hub).toContain("Systems we&apos;ve built");
  });

  it("Vega and Atrium link to their product pages", () => {
    // 2026-11-23: the footer's Products & Work column is retired; the
    // product links live in the nav's Products dropdown and the portfolio
    // cards' Explore CTAs. HIJACK FIX (2026-12-15): same-origin product
    // CTAs are IN-TAB links (external: false) — target="_blank" links
    // were captured by any installed same-origin PWA and launched the
    // app instead of the product page. Cross-origin cards (Kozy Care,
    // Woosh) stay external.
    expect(hub).toContain("label: 'Explore Vega', href: '/vega', external: false");
    expect(hub).toContain("label: 'Explore Atrium', href: '/atrium', external: false");
    expect(hub).toContain("label: 'Visit kozycare.ng', href: 'https://kozycare.ng', external: true");
  });

  it("Kozy Care joins the portfolio, live at kozycare.ng", () => {
    expect(hub).toContain("Kozy Care");
    expect(hub).toContain("https://kozycare.ng");
  });

  it("every work card carries the Built-by mark", () => {
    expect(hub).toContain("Built by PracticePro");
  });

  it("2026-11-23: the footer's Products & Work column is retired — \"a little too much\"", () => {
    // Owner direction: "get rid of the products and work section. i think
    // it is a little too much." The hub footer's middle column (Vega /
    // Atrium / Komplete / Kozy Care / Woosh / Custom systems) is gone —
    // the Our-work section on the page already showcases the systems and
    // the nav's Products dropdown opens each product's page, so the
    // column was repetition. The brand and Company columns survive.
    expect(hubShell).not.toContain("Products &amp; Work");
    expect(hubShell).not.toContain("Custom systems — built to order");
    expect(hubShell).not.toContain("Kozy Care — a client build");
    expect(hubShell).not.toContain("Woosh — free temp email");
    expect(hubShell).not.toContain("onStartKomplete");
    // AUDIT REMEDIATION (2026-12-18, D-S3): the footer brand copy names the
    // three-product family.
    expect(hubShell).toContain("Sentry for the gate");
    expect(hubShell).not.toContain("two products, Vega and Atrium");
    expect(hubShell).toContain(">Company</p>");
  });
});

describe("R62 — the portfolio folds into a hover-expand list; the about copy stops over-flogging the products", () => {
  it("Our Work is a LIST of trigger rows that expand on hover and fold on leave — smooth both ways", () => {
    // Owner: "rather than having a situation where all the things i have
    // built show all at once, we have a list of sorts or sections and
    // when the user hovers over it it opens up to how it looks right now
    // and when the user moves the mouse away from the trigger section, it
    // closes back and both processes should be smooth."
    expect(hubWork).toContain("onMouseEnter");
    expect(hubWork).toContain("onMouseLeave");
    // the smooth open/close: grid-rows 0fr→1fr with a transition (no
    // fixed heights, no JS height math)
    expect(hubWork).toContain("grid-rows-[1fr]");
    expect(hubWork).toContain("grid-rows-[0fr]");
    expect(hubWork).toContain("transition-[grid-template-rows]");
    // the row is a real button with the accessibility contract
    expect(hubWork).toContain("aria-expanded={isOpen}");
    expect(hubWork).toContain("aria-controls={`work-exhibit-${i}`}");
    // touch has no hover: a tap toggles (and keyboard Enter/Space via
    // the detail-0 click)
    expect(hubWork).toContain("if (!canHover || e.detail === 0)");
    // the first row ships open so the affordance is obvious
    expect(hubWork).toContain("useState<number | null>(0)");
    // the always-open card grid is gone — no more every-card-at-once
    expect(hubWork).not.toContain("md:gap-10 max-w-6xl mx-auto\">\n                    {OUR_WORK.map");
  });

  it("the about section drops the product roll-call and the 3-systems enumeration", () => {
    // Owner: "the second and third paragraphs are not necessary i dont
    // think or could be better worded. i certainly dont want to have the
    // issue of vega and atrium over flogged it seems desparate" and
    // "please get rid of that thing where you said 3 systems live in
    // production and then lists them."
    expect(hubAbout).not.toContain("3 systems live in production");
    expect(hubAbout).not.toContain("Kozy Care");
    expect(hubAbout).not.toContain("Vega serves Nigerian law firms");
    expect(hubAbout).not.toContain("vendor and a software partner");
    // the credibility point survives, product-name-free
    expect(hubAbout).toContain("We run our own systems in production every working day");
    expect(hubAbout).toContain("we build that too");
  });
});

describe("W7 — the wow site: real screens, stack, and the preview system", () => {
  it("every project showcases REAL SCREENS captured from the live systems", () => {
    // Vega — product page + real mobile-app screens + client portal.
    // R74: the product-page capture is FRESH (the current navy Seal-logo
    // /vega) and renamed -r74 — the jpg files carry immutable cache
    // headers, so a same-name swap would keep serving the stale capture
    // to returning visitors (the 9573903d lesson).
    expect(hub).toContain("/assets/landing/work/vega-page-r74.jpg");
    expect(hub).toContain("/assets/landing/work/vega-calendar.jpg");
    expect(hub).toContain("/assets/landing/work/vega-messages.jpg");
    expect(hub).toContain("/assets/landing/work/vega-portal.jpg");
    // Atrium — product page + the financials app screen + residents' portal
    expect(hub).toContain("/assets/landing/work/atrium-page.jpg");
    expect(hub).toContain("/assets/landing/work/atrium-financials.jpg");
    expect(hub).toContain("/assets/landing/work/atrium-portal.jpg");
    // Kozy Care — the client's live customer-facing system
    expect(hub).toContain("/assets/landing/work/kozy-home.jpg");
    expect(hub).toContain("/assets/landing/work/kozy-services.jpg");
    expect(hub).toContain("/assets/landing/work/kozy-memberships.jpg");
  });

  it("each project presents its stack and what's inside it", () => {
    expect(hub).toContain("Built with");
    expect(hub).toContain("Inside the system");
    // Stack chips for all three systems (honest — verified against the repos)
    expect(hub).toContain("'React + TypeScript', 'Convex'");
    expect(hub).toContain("'Gemini AI'");
    expect(hub).toContain("'Next.js', 'Prisma + Supabase'");
    expect(hub).toContain("'Paystack'");
    // What's inside
    expect(hub).toContain("'AI drafting — DraftPro & ALOA'");
    expect(hub).toContain("'GPS rider dispatch — 12 zones'");
  });

  it("the preview modal opens per project and offers the live system + contact", () => {
    expect(hub).toContain("WorkDetailModal");
    expect(hub).toContain("Preview the system");
    expect(hub).toContain("Ask us about a system like this");
  });

  it("the hero is the ambient workspace STILL — no canvas, no video, no motion (R45→R46)", () => {
    // R45 (owner direction): "get rid of the internet clusters" — the
    // NetworkScene canvas and its structural CSS fallback are retired
    // from the hero. R46 (owner direction): "stop it from moving about
    // and being creepy" — the video loop is retired too; the same
    // photograph stays, stopped. Nothing in the hero animates.
    expect(hubHeroSection).not.toContain("NetworkScene");
    expect(hubHeroSection).not.toContain("w8-scene-enter");
    expect(css).not.toContain(".r42-net-fallback");
    expect(hub).not.toContain("HubScene");
    // R46: no video element, no loop file, no cue bob left in the CSS.
    expect(hubHeroSection).not.toContain("<video");
    expect(hubHeroSection).not.toContain("ambient-loop");
    expect(hubHeroSection).not.toContain("autoPlay");
    expect(css).not.toContain("w7-cue-bob");
  });
});

describe("W8 — structured fluidity: the lattice system", () => {
  it("the hero shows structure that morphs — a converging network, not a blob (W8→R42)", () => {
    // R45: the network fallback is retired with the clusters. The card
    // entrance (r42-card-in) is retired too — 2026-12-12 declutter: the
    // hero's Ecosystem Switcher box was the entrance's only consumer,
    // and the class + keyframes are deleted with it.
    expect(hub).not.toContain("r42-net-fallback");
    expect(hub).not.toContain("r42-card-in");
    expect(css).not.toContain(".r42-card-in");
  });


  it("sections pour into each other through visible SVG waves that morph as you scroll (W10, restored)", () => {
    expect(hub).toContain("FluidSeam");
    // R72: the hero→ticker seam is RETIRED — the ticker docks to the
    // hero's bottom on the same ground (owner: "why does it sit
    // separately on that strip… attach it to the bottom of the first
    // page"). The 2026-12-12 light rebuild re-registers the waves at the
    // page's contrast moments: the first pour takes the hero's ivory
    // ground into the white body, the mid-page pours carry the dark
    // portfolio gallery, and the final pour takes the body's ivory into
    // the ink close.
    expect(hubIndex).not.toContain('<FluidSeam from="#FBFBF9" to="#0A101C" phase={0}');
    expect(hubIndex).not.toContain('<FluidSeam from="#0A101C" to="#FFFFFF" phase={1}');
    expect(hubIndex).toContain('<FluidSeam from="#F7F8F6" to="#FFFFFF" phase={1}');
    expect(hubIndex).toContain('<FluidSeam from="#F7F8F6" to="#11181C" phase={3}');
  });


  it("the nav carries a fluid pill that morphs between sections (W8, restored)", () => {
    expect(hub).toContain("w8-nav-pill");
  });


  it("the hero is the light editorial page — the copy left, the silk ribbons right (R42→R46, rebuilt + decluttered 2026-12-12)", () => {
    // R42: the orb retired. R45: the clusters are GONE. R46 (owner):
    // "stop it from moving about and being creepy" — no video, no photo.
    // 2026-12-12 (the owner's parent-company brief): the hero is the
    // light editorial page — the owner-supplied copy word for word on
    // the warm ivory canvas. Then the SAME DAY the declutter brief
    // retired the right-hand ECOSYSTEM SWITCHER box (the tabbed
    // Atrium/Vega/Komplete preview) and the "End-to-End Digital
    // Infrastructure" label: "eliminate visual clutter and let the
    // light-mode editorial hero breathe." The R55 ribbons own the
    // right half alone; the product routes live on the nav's Products
    // dropdown and the close strip's institutional pathway.
    expect(hubHeroSection).not.toContain("NetworkScene");
    expect(hubHeroSection).not.toContain("w8-scene-enter");
    expect(hubHeroSection).not.toContain("End-to-End Digital Infrastructure");
    expect(hubHeroSection).toContain("We design, build, and run");
    expect(hubHeroSection).toContain("custom business solutions.");
    // R55: the hairline-ribbon hero — plain 2D canvas, zero dependencies,
    // DPR-clamped, paused off-screen, ONE static frame under reduced
    // motion. The light tone re-inks the silk (deep emerald, normal
    // blend) instead of the navy additive glow.
    expect(hubHeroSection).toContain("<HeroRibbons");
    expect(hubHeroSection).not.toContain("BandsBackground");
    expect(hubHeroSection).toContain("HUB_HERO_GROUND");
    expect(hubHeroSection).not.toContain("ambient-still");
    expect(hubHeroSection).not.toContain("ambient-still-panel.jpg");
    expect(hubHeroSection).not.toContain("object-[72%_center]");
    expect(hubHeroSection).not.toContain("<SwirlBands");
    // R72 geometry holds: the hero cedes its bottom 3rem to the docked
    // ticker — hero + strip = exactly the first viewport.
    expect(hubHeroSection).toContain("min-h-[calc(100dvh-3rem)]");
    expect(hubHeroSection).not.toContain("min-h-[100dvh]");
    // Nothing in the hero itself animates after arrival: no pinging badge
    // dot, no bobbing scroll cue (the chevron rests).
    expect(hubHeroSection).not.toContain("animate-ping");
    expect(hubHeroSection).not.toContain("w7-scroll-cue");
    // THE ECOSYSTEM SWITCHER is RETIRED (2026-12-12 declutter brief —
    // "delete the tabbed Atrium/Vega/Komplete preview box … eliminate
    // visual clutter"): the component, its tablist, its product marks
    // and its captures are all gone from the hero, and the hero no
    // longer takes the onOpenProduct route prop (the nav's Products
    // dropdown and the close strip carry the product routes).
    expect(hubHeroSection).not.toContain("EcosystemSwitcher");
    expect(hubHeroSection).not.toContain("hub-switcher");
    expect(hubHeroSection).not.toContain("Legal Practice OS");
    expect(hubHeroSection).not.toContain("Property Management OS");
    expect(hubHeroSection).not.toContain("The unified suite");
    expect(hubHeroSection).not.toContain("vega-page-r74.jpg");
    expect(hubHeroSection).not.toContain("atrium-page.jpg");
    expect(hubHeroSection).not.toContain("onOpenProduct");
    expect(hubHeroSection).not.toContain("onStartKomplete");
    // The secondary CTA still explores the work in place (scrolls to Our
    // Work), never away.
    expect(hubHeroSection).toContain("onClick={() => scrollTo('ourWork')}");
    expect(hubHeroSection).not.toContain("Vega Legal &amp; Property Suite");
    // R44 (owner: "ensure the font still matches across"): the hero
    // wears the site's own stacks — Space Grotesk display, Figtree body
    // — never the referenced site's fonts. (The IBM Plex Mono labels
    // went with the eyebrow and the switcher box — the decluttered hero
    // carries no small-caps labels at all.)
    expect(hubHeroSection).toContain("font-display");
    expect(hubHeroSection).not.toMatch(/font-(inter|geist)|Inter[, '"]|Geist/);
    // The diorama's stage machinery is gone with it. ("Money recorded" is
    // NOT asserted here — it is also a legitimate What-we-do capability
    // title: "Money recorded the moment it lands".)
    expect(hub).not.toContain("Order arrives");
    expect(hub).not.toContain("Nobody loses it");
    expect(hub).not.toContain("Receipt sent");
    expect(hub).not.toContain("HubScenePoster");
    // Performance + safety contract — now carried by the remaining
    // scene (SystemCoreScene) alone; the hero still needs no canvas.
    expect(hubScenes).toContain("Math.min(window.devicePixelRatio || 1");
    expect(hubScenes).toContain("prefers-reduced-motion");
    expect(hubScenes).toContain("renderer.dispose()");
  });

  it("Phase C — What we build speaks in outcomes, not technology (C4)", () => {
    expect(hub).toContain("Software shaped around how your business already runs");
    expect(hub).toContain("Your tools, wired into one workflow");
    expect(hub).toContain("Customers who help themselves, any hour, any phone");
    expect(hub).toContain("Money recorded the moment it lands");
    expect(hub).toContain("The repetitive work, done for you");
    expect(hub).toContain("Nothing slips, the right person is alerted on time");
    expect(hub).toContain("Your system stays up and your data stays yours");
    // Honest facts stay checkable against the repo.
    // AUDIT REMEDIATION P0.5 (2026-12-18): the Paystack rail is env-gated and
    // dormant by default — the honest register is bank transfer live, card
    // payments activating (matching the product FAQ).
    expect(hub).toContain("bank transfer is live today, with card payments via Paystack activating");
    expect(hub).toContain("NDPA 2023-aligned data handling");
  });

  it("auth lives with the products, not on the company page", () => {
    // The hub hero no longer offers a sign-in…
    expect(hub).not.toContain("Already have an account?");
    // …the shell gates Log In / Get Started to the product pages and
    // offers a quiet conversation on the company page instead. (P0: the
    // ternary NavBar is gone — each shell states its own register.
    // 2026-11-25: ONE honest primary CTA label per product page — the
    // competing "Start Free Trial" label is retired with the false-demo
    // removal round; the trial facts ride the microcopy pills instead.)
    expect(productPages).toContain("Right Actions — Log In / Get Started on product pages");
    expect(hub).toContain("Talk to us");
    expect(hub).toContain("Talk to us about your system");
    // The product pages keep their conversion machinery.
    expect(productPages).toContain("Get Started");
    expect(productPages).toContain("Log In");
    expect(productPages).not.toContain("Start Free Trial");
  });
});

describe("W9/W10/W13 — the living page, then the system core", () => {
  it("the What-we-do visual is a real 3D system core (W13, restored)", () => {
    expect(hub).toContain("SystemCoreScene");
    expect(hub).toContain("w13-canvas");
  });


  it("each capability card carries a quiet, always-on icon chip (W13, restored)", () => {
    expect(hub).toContain("w14-chip");
  });


  it("everything renders INSIDE the canvas (W13, restored)", () => {
    expect(hub).toContain("w13-stage");
    expect(hub).toContain("w13-fallback");
    expect(hub).toContain("w13-caption");
  });


  it("the scene runs on the hero's engine contract (restored)", () => {
    // Same lazy-chunk + pause-offscreen contract the hero scene used.
    // R45: NetworkScene is deleted with the internet clusters; the
    // contract lives on in SystemCoreScene (What we do).
    expect(hubScenes).toContain("SystemCoreScene");
    expect(hubScenes).not.toContain("NetworkScene");
    expect(hubScenes).toContain("Math.min(window.devicePixelRatio || 1");
  });


  it("the riding-squares layer is retired — no stray floaters (W10)", () => {
    expect(hub).not.toContain("SystemSquares");
    expect(css).not.toContain(".w9-squares-canvas");
  });

  it("text settles in softly across the hub (w9 reveal machinery, restored)", () => {
    expect(hub).toContain("w9-reveal");
    expect(hub).toContain("w9-reveal-stagger");
    expect(hub).toContain("w9-step-node");
  });

  it("a workflow & notification capability joins the builder services", () => {
    expect(hub).toContain("Nothing slips, the right person is alerted on time");
  });

  it("the preview goes INSIDE with REAL captures — no mocked-up UI (W10, W15)", () => {
    expect(hub).toContain("SystemTour");
    expect(hub).toContain("tourSystem: 'vega'");
    expect(hub).toContain("tourSystem: 'atrium'");
    expect(hub).toContain("tourSystem: 'kozy'");
    // W15: every stop is a feature story with a Desktop ⇄ Mobile toggle
    // wherever both real captures exist. The owner's review removed the
    // notifications panel (the stop is Messages, the real outbox) and
    // folded the matters board into “Matters” (the detail view).
    expect(tour).toContain("vega-demo-dashboard.jpg");
    expect(tour).toContain("vega-demo-messages.jpg");
    expect(tour).toContain("vega-demo-newmatter.jpg");
    expect(tour).toContain("vega-demo-matter-detail.jpg");
    expect(tour).toContain("vega-demo-billing.jpg");
    expect(tour).toContain("vega-demo-calendar.jpg");
    expect(tour).toContain("vega-demo-aloa.jpg");
    expect(tour).toContain("vega-portal.jpg");
    expect(tour).not.toContain("vega-demo-notifications.jpg");
    expect(tour).not.toContain("vega-demo-matters.jpg");
    // The mobile halves of the toggle pairs.
    expect(tour).toContain("vega-m-dashboard.jpg");
    expect(tour).toContain("vega-m-matters.jpg");
    expect(tour).toContain("vega-m-billing.jpg");
    expect(tour).toContain("vega-m-messages.jpg");
    expect(tour).toContain("atrium-demo-financials.jpg");
    expect(tour).toContain("kozy-order-service.jpg");
    // Every stop educates: outcome headline + “what it takes” ingredients.
    expect(tour).toContain("What it takes");
    expect(tour).toContain("Run the firm from one screen");
    expect(tour).toContain("Meet clients where they already are");
    expect(tour).toContain("Deadlines that compute themselves");
    // The form-factor toggle exists where both surfaces exist.
    expect(tour).toContain("'Desktop'");
    expect(tour).toContain("'Mobile'");
    // Auto-advance walk + pause on hover.
    expect(tour).toContain("DWELL_MS");
    expect(tour).toContain("onMouseEnter");
  });

  it("the tour is honest: every screen is labelled with exactly what it is", () => {
    expect(tour).toContain("Real app · demo data");
    expect(tour).toContain("The real mobile app");
    // R74: the Live-site badge retires — public pages carry no badge
    // (showing the real thing says it); the badge type is optional.
    expect(tour).toContain("badge?: string");
    expect(tour).not.toContain("Guided tour · demo data");
  });

  it("Kozy Care's live gallery grows — booking, portal sign-in, partner network", () => {
    expect(hub).toContain("/assets/landing/work/kozy-book.jpg");
    expect(hub).toContain("/assets/landing/work/kozy-login.jpg");
    expect(hub).toContain("/assets/landing/work/kozy-partners.jpg");
    expect(hub).toContain("Payments, receipts & invoices — Paystack");
  });
});

describe("W11 — the interiors go real, and our own tool joins the portfolio", () => {
  it("Kozy Care quotes its real tagline on the card", () => {
    expect(hub).toContain("Uncompromising care. Exceptional convenience.");
  });

  it("the Kozy tour goes INSIDE — ordering, portal, membership", () => {
    // The signed-in ordering flow, captured from the live product.
    expect(tour).toContain("kozy-order-service.jpg");
    expect(tour).toContain("kozy-order-logistics.jpg");
    expect(tour).toContain("kozy-order-checkout.jpg");
    // The customer portal with a live order and its detail.
    expect(tour).toContain("kozy-portal-order.jpg");
    expect(tour).toContain("kozy-order-detail.jpg");
    // Membership states — joining and an active plan.
    expect(tour).toContain("kozy-membership-join.jpg");
    expect(tour).toContain("kozy-membership-active.jpg");
    // Round 51 hygiene (2026-12-03): the invoice + admin-console captures
    // (kanban/CRM/members/riders form) were REMOVED — their pixels carried
    // real personal data (customer records with phones, bank details,
    // staff/operator names, typed form values). Demo-only captures stay.
  });

  it("the Kozy gallery carries the interiors too", () => {
    expect(hub).toContain("/assets/landing/work/kozy-order-service.jpg");
    expect(hub).toContain("/assets/landing/work/kozy-portal-order.jpg");
    expect(hub).toContain("/assets/landing/work/kozy-membership-active.jpg");
  });

  it("Woosh — a free tool we run — joins the portfolio as a fourth entry", () => {
    expect(hub).toContain("name: 'Woosh'");
    expect(hub).toContain("https://woosh.dpdns.org");
    expect(hub).toContain("tourSystem: 'woosh'");
    // The stack story is capability-honest (no invented framework).
    expect(hub).toContain("REST API + webhooks");
    expect(hub).toContain("Verification-code extraction");
  });

  it("R54 — the work cards carry just the names, no badge taxonomy", () => {
    // Owner direction (Prompt 4): "There's no need to add a product…
    // Let's not put a free tool. Let's not put built for a client.
    // Let's not put a product… Let's just have the names of the
    // things." The category pills and their icon chips are retired;
    // the intro no longer enumerates the taxonomy either.
    expect(hubWork).not.toContain("badge: 'A product'");
    expect(hubWork).not.toContain("badge: 'A free tool'");
    expect(hubWork).not.toContain("badge: 'Built for a client'");
    expect(hubWork).not.toContain("badgeClass");
    expect(hubWork).not.toContain("iconClass");
    // The four systems keep their names and taglines.
    expect(hubWork).toContain("name: 'Vega'");
    expect(hubWork).toContain("name: 'Atrium'");
    expect(hubWork).toContain("name: 'Kozy Care'");
    expect(hubWork).toContain("name: 'Woosh'");
    // The intro's taxonomy sentence is gone with the pills.
    expect(hub).not.toContain("Two products we run ourselves");
  });

  it("the Woosh tour shows the real tool in action, including Kozy mail", () => {
    expect(tour).toContain("woosh-home.jpg");
    expect(tour).toContain("woosh-inbox.jpg");
    expect(tour).toContain("woosh-message.jpg");
    expect(tour).toContain("woosh-dark.jpg");
    expect(tour).toContain("woosh-api.jpg");
  });

  it("Woosh stays in the portfolio; the footer column is retired (2026-11-23)", () => {
    expect(hubWork).toContain("name: 'Woosh'");
    expect(hubShell).not.toContain("Woosh — free temp email");
  });
});

describe("W14 — navigation truth, the pulse, the descent and the pitch", () => {
  it("the ATRIUM logo carries you home; the VEGA mark reloads its own page (2026-11-22)", () => {
    // R21: on a product page the brand is the PRODUCT lockup (mark +
    // wordmark). W14 made it navigate back to the hub on both product
    // pages. 2026-11-22 owner direction splits the contract: on /vega the
    // mark is THE PAGE'S OWN BRAND — clicking it RELOADS the current
    // page and never routes back to PracticePro, and the "← ALL
    // PRODUCTS" breadcrumb is retired from the desktop masthead AND the
    // mobile sheet (cross-product discovery keeps the Products dropdown
    // and the footer). Atrium keeps the W14 hub return unchanged.
    // R24 (owner, 2026-10-13): no visible "BY PRACTICEPRO" line in the
    // header lockup — the header is mark + wordmark only. The company
    // attribution lives in the footer brand column (one occurrence per
    // shell source). 2026-11-22 footer cleanup: Vega's attribution is
    // re-cased "by PracticePro" (audit P1-9 spelling unification, 2026-12-18)
    // and seated below the mark+wordmark
    // lockup (mirroring the header); Atrium keeps the mono caps.
    expect(vegaShell).toContain('aria-label="Vega — reload this page"');
    expect(vegaShell).toContain("window.location.reload()");
    expect(vegaShell).not.toContain("All Products");
    expect(vegaShell).not.toContain("ArrowLeftIcon");
    expect(vegaShell).not.toContain("onBackToHub");
    expect(atriumShell).toContain('aria-label="Atrium — a PracticePro product, back to all products"');
    expect(productPages).toContain("onClick={onBackToHub}");
    expect(hub).toContain("onClick={() => scrollTo('home')}");
    expect(productPages).toContain("pathname !== '/'");
    expect(productPages).toContain("navigate('/')");
    expect((vegaShell.match(/by PracticePro/g) || []).length).toBe(1);
    expect((atriumShell.match(/BY PRACTICEPRO/g) || []).length).toBe(1);
  });

  it("selecting a product STAYS IN THIS TAB (hijack fix 2026-12-15, supersedes R21)", () => {
    // window.open('/vega', '_blank') was a NEW-BROWSING-CONTEXT navigation
    // inside every installed PWA's manifest scope ('/'), so Android Chrome
    // handed it to the installed WebAPK — the visitor tapped Products →
    // Vega on the website and landed in the PWA's login screen. The
    // product-selection surfaces now do a same-tab router navigation:
    // pushState cannot be captured, and the product page renders in the
    // tab the visitor is already browsing.
    // AUDIT REMEDIATION (2026-12-18, D-S3): three products — the ternary
    // gained the /visitormanagement leg. Same-tab rule unchanged.
    expect(surfaces).toContain("navigate(p === 'vega' ? '/vega' : p === 'atrium' ? '/atrium' : '/visitormanagement')");
    expect(surfaces).not.toContain("window.open(p === 'vega'");
    // Every product-selection surface navigates in-tab.
    expect(hub).toContain("onOpenProduct('vega')");
    expect(hub).toContain("onOpenProduct('atrium')");
    // AUDIT REMEDIATION (2026-12-18, D-S3): Sentry joins the in-tab handler.
    expect(hub).toContain("onOpenProduct('sentry')");
    // The final-CTA pathway strip rides the same in-tab handler.
    expect(hub).toContain("onClick={() => onOpenProduct('atrium')}");
    expect(hub).toContain("onClick={() => onOpenProduct('vega')}");
    // The work cards' Explore CTAs are in-tab anchors for same-origin
    // products (2026-11-23 footer retirement stands; cross-origin cards
    // keep target="_blank").
    expect(hub).toContain("label: 'Explore Vega', href: '/vega', external: false");
    expect(hub).toContain("label: 'Explore Atrium', href: '/atrium', external: false");
  });

  it("the hero sells the problem, not the product catalogue", () => {
    // The "Our products" quick-links are gone from the hero — too early.
    expect(hub).not.toContain("Our products</span>");
    // R40: the pain-first hero description ("Spreadsheets, chat threads,
    // memory and paper will get a business started...") belonged to the
    // retired Sound-familiar? mirror; the hero now states what we do.
    // R42: the hero copy is the owner-supplied glassmorphic brief.
    expect(hub).not.toContain("Spreadsheets, chat threads, memory and paper");
    expect(hub).toContain("We design, build, and run");
    expect(hub).toContain("custom business solutions.");
    expect(hub).toContain("From custom software and system integrations");
  });

  it("R40: the pain-mirror (\"Sound familiar?\") is retired — the hub leads with the work", () => {
    // Owner direction (R40): "get rid of the sound familiar? page all
    // together — I don't think we need it any more." Old expectation: the
    // hub carried PainMirrorSection between the marquee and What we do, with
    // four operator worlds (Ada Eze / Dr. Emeka Okoro / Chuka Obi / Tunde
    // Baku). New expectation: the section file is deleted and the hub index
    // mounts nothing between MarqueeStrip and the What-we-do seam — the
    // hub's pitch opens with what we do, not the visitor's pain.
    expect(hubIndex).not.toContain("PainMirrorSection");
    expect(hubIndex.indexOf("<MarqueeStrip />")).toBeGreaterThan(-1);
    expect(hubIndex.indexOf("<WhatWeDoSection")).toBeGreaterThan(hubIndex.indexOf("<MarqueeStrip />"));
  });

  it("R72: the capabilities ticker is the hero's docked base bar — attached to the bottom of the first page", () => {
    // Owner direction: "there is a ticker that scrolls across showing the
    // sort of thing that practice pro does… why does it sit separately on
    // that strip… why not attach it to the bottom of the first page, instead
    // of having it be separate from the first page. make this neater and a
    // slightly slimmer profile." The strip rides NO seam: it mounts directly
    // under the hero, on the hero's own navy ground behind a single
    // hairline, and the hero cedes exactly its height so the pair fills the
    // first viewport together.
    const heroAt = hubIndex.indexOf("<HubHero");
    const marqueeAt = hubIndex.indexOf("<MarqueeStrip />");
    expect(marqueeAt).toBeGreaterThan(heroAt);
    // No seam between the hero and its base bar.
    expect(hubIndex.slice(heroAt, marqueeAt)).not.toContain("FluidSeam");
    // The first seam comes AFTER the strip and pours the hero ground
    // (#F7F8F6 ivory) into the white body.
    const firstSeamAfter = hubIndex.indexOf("<FluidSeam", marqueeAt);
    expect(firstSeamAfter).toBeGreaterThan(marqueeAt);
    expect(hubIndex.slice(marqueeAt, firstSeamAfter + 200)).toContain('from="#F7F8F6" to="#FFFFFF"');
    // The strip: a fixed slim 48px bar (h-12) on the hero's own ground,
    // hairline top border only — not the old padded band (no py-5, no
    // border-y, no separate ground). 2026-12-12: the hero's ground is the
    // ivory canvas, so the strip re-inks to it (ink mono caps, emerald
    // diamonds, a slate hairline).
    expect(hubMarquee).toContain("h-12");
    expect(hubMarquee).toContain("border-t border-[#11181C]/10");
    expect(hubMarquee).toContain("bg-[#F7F8F6]");
    expect(hubMarquee).not.toContain("py-5");
    expect(hubMarquee).not.toContain("border-y");
    expect(hubMarquee).not.toContain("bg-[#050B18]");
    expect(hubMarquee).not.toContain("bg-[#0A101C]");
    // And the hero cedes exactly 3rem so hero + strip = the first page.
    expect(hubHeroSection).toContain("min-h-[calc(100dvh-3rem)]");
  });

  it("the descent: shapes land in their cards, the Iso watermarks return (W14, restored)", () => {
    // The scroll-linked descent is back: useLandingCards lands each card's
    // wireframe shape; CARD_SHAPES are the iso watermarks.
    expect(hub).toContain("useLandingCards");
    expect(hub).toContain("w14-card");
    expect(hub).toContain("CARD_SHAPES");
    expect(hub).toContain("Iso");
  });
});

describe("W1/W2 — company-behind-products framing on the website", () => {
  it("the footer names the company's role and carries the Built-by mark", () => {
    expect(hub).toContain(
      "We design, build and run the systems businesses manage their affairs with"
    );
    expect(hub).toContain("From Lagos, for businesses anywhere");
    // hub-restore: the W18 footer attribution line (bottom bar). AUDIT
    // REMEDIATION (2026-12-18, D-S3): Sentry joins the attribution.
    expect(hub).toContain("Vega &amp; Atrium &amp; Sentry · Built by PracticePro");
  });

  it("the attribution eyebrow survives on Atrium's hero; Vega's is retired (R69)", () => {
    // R56: both product heroes carried a Built-by attribution eyebrow.
    // R69 (owner direction): "Remove the small pill badge at the top of
    // the hero section that currently reads 'LEGAL WORKFLOW AUTOMATION –
    // BUILT BY PRACTICEPRO'" — Vega's is gone (the attribution itself
    // survives on the Vega footer's 'A PracticePro product', D8, and on
    // the hub). Atrium's eyebrow is untouched.
    expect(vegaSite).not.toContain("Legal Workflow Automation — Built by PracticePro");
    expect(vegaHero).not.toContain("{eyebrow}");
    expect(atriumSite).toContain("'Atrium · Built by PracticePro'");
  });

  it("sections name the product, never 'run on PracticePro'", () => {
    // Pass B: both attestations live in the product-owned files.
    // R80: the Vega trust band's EYEBROW PILL is gone (owner: "Get rid
    // of the pill that says why firms run on Vega") — the product-name
    // attestation survives in the band's own copy, not the pill.
    expect(vegaCredentials).not.toContain(">Why firms run on Vega<");
    expect(vegaCredentials).toContain("how you practise");
    expect(atriumWhyRunOn).toContain("Why portfolios run on Atrium");
    expect(surfaces).not.toContain("run on PracticePro");
  });

  it("R29 — the possessive register is retired; the product family", () => {
    // Owner direction: the site must stop saying "our product" — and it
    // must be clear what the company ships. R54 retired the badge taxonomy;
    // the S1 round made Komplete internal-only (two public workspace
    // products); the 2026-12-18 audit remediation (D-S3) adds Sentry as the
    // third public product.
    expect(hubWork).not.toContain("badge: 'Our product'");
    // The closing CTA counts them and points at the family.
    expect(hubFinalCTA).toContain("If one of the products already fits");
    // AUDIT REMEDIATION (2026-12-18, D-S3): three public products now — the
    // pathway strip carries the third leg (the gatehouse) and the button no
    // longer says "both".
    expect(hubFinalCTA).toContain("Explore the products");
    expect(hubFinalCTA).toContain("The gatehouse");
    expect(hubFinalCTA).toContain("Explore Sentry");
    // The footers name the family, not possess it.
    expect(hubShell).toContain("Sentry for the gate");
    expect(vegaShell).toContain("Sentry for the gate");
    expect(atriumShell).toContain("Sentry for the gate");
    // No possessive product phrasing survives anywhere on the surfaces.
    expect(surfaces).not.toContain("our product");
    expect(surfaces).not.toContain("Our product");
    expect(surfaces).not.toContain("our products");
    expect(surfaces).not.toContain("Our products");
    // Komplete is framed as the two together, never a third product.
    // SIMPLIFY S1 (owner decision 2026-12-18): the public Vega site sells
    // VEGA only — the Komplete cross-sell card is GONE (doc 04 §3 action 1).
    expect(vegaFinalCTA).not.toContain("Vega and Atrium in one workspace");
    expect(vegaFinalCTA).not.toContain("Explore Komplete");
    expect(vegaFinalCTA).not.toContain("onSignup('unified')");
  });

  it("R29 — logging out of the workspace lands on the user's own product page", () => {
    // Owner direction: sign-out from the app goes to the product's landing
    // page (/vega or /atrium), not the company hub. AuthContext consumes
    // the ProductProvider signal via the appProductSignal module bridge.
    const auth = read("src", "contexts", "AuthContext.tsx");
    const signal = read("src", "utils", "appProductSignal.ts");
    const productCtx = read("src", "contexts", "ProductContext.tsx");
    expect(signal).toContain("export function productLandingPath");
    expect(signal).toContain("return '/vega'");
    expect(signal).toContain("return '/atrium'");
    expect(auth).toContain("getActiveAppProduct()");
    expect(auth).toContain("productLandingPath(appProduct)");
    expect(productCtx).toContain("setActiveAppProduct");
  });
});

describe("Vega rebrand — the R56 light-enterprise page", () => {
  it("R56: /vega renders ONLY Vega-owned sections — SIX core bands, consolidated", () => {
    // P0 split: the vega render branch moved verbatim into its own file,
    // src/sites/vega/index.tsx — the <main> element IS the branch (the
    // shell chrome below it is the site's own, not shared sections).
    const body = vegaSite.slice(
      vegaSite.indexOf("<VegaHero"),
      vegaSite.indexOf("</main>")
    );
    // None of the shared template sections render on /vega.
    for (const s of [
      "StatsDemarcator",
      "FeaturesSection",
      "TrustBadgesStrip",
      "AICapabilitiesSection",
      "PricingSection",
      "HowItWorksSection",
      "WhyRunOnSection",
      "FAQSection",
      "FinalCTASection",
    ]) {
      expect(body).not.toContain(`<${s}`);
    }
    // The R56 consolidation (owner: "a lot of pages and a lot on there
    // that isn't necessary" → "compress the landing page down to 6 core,
    // highly engaging sections"): twelve bands fold to six — the hero,
    // the tabbed Core Suite hub, the Nigeria differentiators, the
    // trust/segments band, pricing (with the folded FAQ), the final CTA.
    // 2026-11-22: the Institutional Readiness positioning band joins
    // between trust and pricing (owner spec) — seven bands, one quiet
    // addition, no consolidation undone.
    // 2026-11-22 (dual-mode Vox): the ALOA Vox voice-workspace band
    // joins between the suite hub and the Nigeria differentiators
    // (owner spec) — eight bands, still one quiet addition at a time.
    const order = (body.match(/<(Vega[A-Za-z]+)/g) || []).map((t) =>
      t.slice(1)
    );
    expect(order).toEqual([
      "VegaHero",
      "VegaSuite",
      "VegaVox",
      "VegaWhyNigeria",
      "VegaTrust",
      "VegaInstitutional",
      "VegaPricing",
      "VegaFinalCTA",
    ]);
  });

  it("R56: the team/collaborative side rides the Suite's Team Workflows tab", () => {
    // R43 (kept in substance): buyers still need to know it has a
    // team/collaborative side — real captures (the per-counsel task
    // board and a matter's discussion thread) and honest multi-user
    // copy, now inside the tabbed hub instead of a standalone band.
    expect(vegaSuite).toContain("Team Workflows");
    expect(vegaSuite).toContain("The whole team");
    expect(vegaSuite).toContain("/assets/landing/app/tasks-team.jpg");
    expect(vegaSuite).toContain("/assets/landing/app/matter-notes.jpg");
    // R74: the 'LIVE CAPTURE —' label prefix retires everywhere (owner:
    // a live shot needs no caption — showing it says it). TASTE PASS
    // 2026-12-12 (the Atrium page's caption retirement, applied to Vega):
    // the mono museum-captions under the exhibits are gone entirely —
    // the exhibit chip labels the view, the tab copy explains it.
    expect(vegaSuite).toContain("label: 'Ledger'");
    expect(vegaSuite).not.toContain("caption:");
    expect(vegaSuite).not.toContain("LIVE CAPTURE");
  });

  it("the vega branch never imports an atrium component and vice versa", () => {
    // Cross-page isolation: vega files import no atrium components.
    for (const src of [vegaHero, vegaSuite, vegaProcedure, vegaCredentials, vegaFAQ, vegaFinalCTA]) {
      expect(src).not.toContain("sites/atrium/");
      expect(src).not.toContain("../../atrium/");
      expect(src).not.toContain("AtriumHero");
      expect(src).not.toContain("AtriumReceipt");
    }
  });

  it("R56: the hero is the light-enterprise register — white ground, focused copy + clip band (rebuilt 2026-12-12)", () => {
    // R56 (owner: "a clean, modern, light-themed, enterprise-grade landing
    // page"): the full-screen photograph and its dark gradient are
    // RETIRED; the hero is white. The chambers headline and CTA remain the
    // focus without a large matter-preview card competing with them.
    expect(vegaHero).not.toContain("bg-clip-text");
    expect(vegaHero).not.toContain("text-transparent");
    expect(vegaHero).not.toContain("vg-pleading");
    expect(vegaHero).not.toContain("vg-doc__line");
    expect(vegaHero).not.toContain("In the High Court of Lagos State");
    expect(vegaHero).not.toContain("ChatRow");
    expect(vegaHero).not.toContain("ALOA · Online");
    // The photograph hero and its dark gradient are retired.
    expect(vegaHero).not.toContain("vega-hero-");
    expect(vegaHero).not.toContain("from-slate-950");
    expect(vegaHero).not.toContain("View scene");
    expect(vegaHero).not.toContain("setInterval");
    expect(vegaHero).not.toContain("<SwirlBands");
    expect(vegaHero).not.toContain("BandsBackground");
    // The light register: white ground, the lifestyle-video hero (R65/R67:
    // the R56 hairline grid + pastel ribbon are retired — the clip is the
    // ground now), the crisp slate headline, the navy accent.
    expect(vegaHero).toContain('className="relative overflow-hidden bg-white"');
    expect(vegaHero).toContain("HeroVideo");
    expect(vegaHero).not.toContain("backgroundImage"); // the R56 grid, retired R66
    expect(vegaHero).not.toContain("rgb(79 70 229 / 0.07)"); // the pastel ribbon, retired R66
    expect(vegaHero).toContain("font-display");
    expect(vegaHero).not.toContain("font-vega");
    expect(vegaHero).toContain("text-slate-900");
    expect(vegaHero).toContain("text-[#1E3A8A]");
    expect(vegaHero).not.toContain("bg-vega-parchment");
    expect(vegaHero).not.toContain("h-px w-24 bg-vega-gilt");
    expect(vegaHero).not.toContain("vg-hero-bg");
    expect(vegaHero).not.toContain("vg-grain");
    // The oversized matter-preview card stays out of the landing hero.
    expect(vegaHero).not.toContain("MatterPreview");
    expect(vegaHero).not.toContain("LIVE MATTER");
    expect(vegaHero).not.toContain("High Court of Lagos State");
    expect(vegaHero).not.toContain("Court of Appeal, Lagos Division");
    // 2026-11-22 (owner direction): the standalone app.fixture.example
    // Dashboard viewer card stays retired; all-views browsing lives inside
    // the explorer's See All gallery.
    expect(vegaHero).not.toContain("/assets/landing/app/dashboard.jpg");
    expect(vegaHero).not.toContain("app.fixture.example");
    expect(vegaHero).not.toContain("AppShotLightbox");
    expect(vegaHero).not.toContain("ExpandHint");
    expect(vegaHero).not.toContain("OPEN THE INTERACTIVE PREVIEW");
    expect(vegaHero).not.toContain("LIVE CAPTURE");
    // The headline sells the courtroom register (2026-12-12 brief).
    expect(vegaHero).toContain("Run the chambers");
    expect(vegaHero).toContain("without dropped dates or scattered files.");
    // AUDIT REMEDIATION P0.3 (2026-12-18): the trial pill now states the
    // real eligibility (trials ride the Growth tier; Pro/Enterprise are
    // payment-only — OnboardingWizard hides the trial button on the highest
    // tier). The old universal "30-DAY TRIAL" pill over-promised.
    expect(vegaHero).toContain("START FREE · GROWTH INCLUDES A 30-DAY TRIAL · DRAFTPRO INCLUDED");
    // 2026-11-25 (product-scoped signup round): ONE honest primary CTA —
    // "Get Started" opens the Vega-scoped signup modal directly (Vega —
    // Legal OS pre-selected). The "View Live Demo" secondary CTA is
    // RETIRED with the false-demo removal: it opened the LeadCaptureModal
    // ("Access Interactive Demo"), whose production behavior was a
    // lead-capture hand-off to signup — a bait-and-switch that no longer
    // has a place on the page. No demo option was added to compensate.
    // The suite showcase keeps the captures and stays reachable from the
    // nav's "The Suite" (scrollTo('suite') in VegaShell).
    expect(vegaSite).toContain("Get Started");
    expect(vegaSite).not.toContain("View Live Demo");
    expect(productPages).not.toContain("View Live Demo");
    expect(vegaShell).toContain("scrollTo('suite')");
  });

  it("R70: the band is the landing-page background again at EVERY width — the under-2xl card retires; the de-shove, the zero-crop and the clip playlist hold", () => {
    // R70 (owner, verbatim shape): "it is supposed to be on the
    // landingpage background — put it back there." R68 had demoted the
    // clip to a framed card below the copy for every width under 2xl
    // (only >=1536px kept the band); the owner rejected that on seeing
    // it live. R68's own de-shove ("i dont like the manner the vidoe is
    // shoved to the top of the screen") and the seamless playlist ("i
    // have a new set of videos... it should cycle between the videos
    // seamlessly. lets keep this current one. then we use the one with
    // the man next") hold unchanged.
    const heroVideo = read("src", "components", "HeroVideo.tsx");
    // THE PLAYLIST: clip 1 (the typist, R66's assets, kept first) and
    // clip 2 (the cufflink man) cycle with a dissolve; single-clip
    // looping still works while the owner's remaining uploads land.
    expect(heroVideo).toContain("/video/vega-hero.webm");
    expect(heroVideo).toContain("/video/vega-hero-2.webm");
    expect(heroVideo).toContain("/video/vega-hero-2.mp4");
    expect(heroVideo).toContain("ADVANCE_AT");
    expect(heroVideo).toContain("PREFETCH_AT");
    expect(heroVideo).toContain("loop={CLIPS.length === 1}");
    // The cycle is a crossfade over a held frame, never a dip to white.
    expect(heroVideo).toContain("setLast");
    expect(heroVideo).toContain("zIndex: i === active ? 30 : i === last ? 20 : 10");
    // Zero-crop contract (R67) survives: the exact-16:9 band.
    expect(heroVideo).toContain("aspect-video");
    // THE BACKGROUND AT EVERY WIDTH: one presentation, unprefixed — the
    // band is the landing-page background at every viewport, sitting
    // FLUSH under the fixed header (Task 97: top-[calc(4rem+safe-area)],
    // replacing the retired R68 top-24 de-shove), and the R68 card
    // variant is retired entirely.
    expect(heroVideo).toContain("absolute inset-x-0 top-[calc(4rem+env(safe-area-inset-top,0px))] z-0");
    expect(heroVideo).not.toContain("2xl:top-0");
    expect(heroVideo).not.toContain("rounded-3xl");
    expect(heroVideo).not.toContain("ring-1 ring-slate-900/10");
    // THE STACKING PIN: the band must be its own stacking context below
    // the copy — without z-0 the layer z-indexes escape and the video
    // paints OVER the copy wrapper's z-10 (the R68 acceptance VLM
    // caught the headline invisible under the clip).
    expect(heroVideo).toContain("z-0");
    // THE VEIL LADDER (R70, measured): one rung per width range, each
    // holding its plateau just past that range's measured copy tail
    // (2xl <=57%, xl <=64.3%, lg <=75.3%, below lg to ~88%) — the veils
    // ride at EVERY width now, and the action zone below the copy stays
    // clear on every rung.
    expect(heroVideo).toContain("hidden 2xl:block absolute inset-0");
    expect(heroVideo).toContain("xl:block 2xl:hidden absolute inset-0");
    expect(heroVideo).toContain("lg:block xl:hidden absolute inset-0");
    expect(heroVideo).toContain("lg:hidden absolute inset-0");
    // THE COPY RIDES THE BAND: the copy wrapper precedes the HeroVideo
    // in the section, is min-h'd to the band's box (4rem + safe-area
    // offset + 56.25vw band height — min-h, not h, because at narrow
    // widths the copy is taller than the band and runs past the foot
    // onto white) and anchors the copy at 11.5vw — R69's measured seat
    // (Task 97: the offset tracks the band's flush-under-header top).
    const heroOrder = vegaHero.indexOf('className="relative z-10');
    const clipOrder = vegaHero.indexOf("<HeroVideo />");
    expect(heroOrder).toBeGreaterThan(-1);
    expect(clipOrder).toBeGreaterThan(heroOrder);
    expect(vegaHero).toContain("pt-[calc(4rem+env(safe-area-inset-top,0px)+11.5vw)]");
    expect(vegaHero).toContain("min-h-[calc(4rem+env(safe-area-inset-top,0px)+56.25vw)]");
    expect(vegaHero).not.toContain("2xl:h-[calc(4rem+56.25vw)]");
    expect(vegaHero).not.toContain("56.25vw_-_39.875rem");
  });

  it("R69: the hero eyebrow retires and the live captures gain presence + the lightbox gallery", () => {
    // Owner direction (verbatim shape): remove the hero's pill badge; on
    // the live captures display overlapping team avatars with a +5
    // overflow badge between the bell and the profile, clickable to a
    // Send-Direct-Message menu; click-to-expand opens a lightbox that
    // walks ALL app views without closing, each view prominently
    // labeled.
    const collab = read("src", "sites", "vega", "sections", "CollabPresence.tsx");
    const lightbox = read("src", "sites", "vega", "sections", "AppShotLightbox.tsx");
    const appShot = read("src", "sites", "vega", "sections", "VegaAppShot.tsx");
    // The eyebrow pill is gone and the anchor absorbs its block.
    expect(vegaHero).not.toContain("LEGAL WORKFLOW");
    expect(vegaHero).not.toContain("bg-indigo-50 px-4 py-1.5");
    // THE PRESENCE OVERLAY: overlapping initials + the +5 overflow chip,
    // pinned into the measured bell→profile gap (cqw geometry), the
    // dropdown with Send-Direct-Message + the honest demo note, and the
    // roster visible on hero + suite captures and inside the lightbox.
    expect(collab).toContain("+5");
    expect(collab).toContain("Send direct message to");
    // R74: the roster WRITES messages now — a DM composer for one, a
    // group composer for several, and the delivered mini-thread with
    // the app hand-off (the old static demo note retires).
    expect(collab).toContain("New group message");
    expect(collab).toContain("Inside Vega this thread lives in Messages");
    expect(collab).toContain("Message ");
    // R78: re-measured on the current captures — the stack centers in the
    // bell→profile gap with ~0.5% clearance both sides (was 8.55cqw
    // edge-to-edge, hugging the profile text — the owner's "too
    // prominent / floating awkwardly" report). Smaller avatars (1.6cqw,
    // was 1.95).
    expect(collab).toContain("8.75cqw");
    expect(collab).toContain("s(1.6)");
    expect(collab).toContain("COLLAB_ROSTER");
    // The presence overlay still rides the suite cards (quiet chrome,
    // R71) — but R80 moves the interactive preview into the lightbox, so
    // the hero card is a CLEAN capture (no CollabPresence, no hotspots).
    expect(vegaHero).not.toContain("<CollabPresence");
    expect(vegaHero).not.toContain("<DashboardHotspots");
    expect(vegaSuite).toContain("CollabPresence");
    expect(collab).toContain("revealed?: boolean");
    expect(collab).toContain("onHoverChange");
    // R80: the editor capture is re-captured as editor-r81.jpg (reduced
    // top gap: the pt-32 detach retired, no empty letterhead band).
    expect(vegaSuite).toContain("collab={exhibit.src !== '/assets/landing/app/editor-r81.jpg'}");
    // THE LIGHTBOX: shared gallery — every suite exhibit; labeled with
    // the exhibit + group vocabulary; ←/→/Escape; the pill strip walks
    // everything. R78: the walk is PAGE_GROUPS — the app's own page
    // order under a visible "App views" section label — and the overlays
    // are load-gated + exhibit-keyed. 2026-11-22: the hero card is
    // RETIRED — the gallery opens from the suite (tab exhibits + See
    // All) only.
    expect(vegaHero).not.toContain("AppShotLightbox");
    expect(vegaHero).not.toContain("PAGE_GROUPS");
    expect(vegaSuite).toContain("AppShotLightbox");
    expect(lightbox).toContain("ArrowRight");
    expect(lightbox).toContain("ArrowLeft");
    expect(lightbox).toContain("'Escape'");
    expect(lightbox).toContain("aria-modal");
    // R78: badges never float over loading or swapped previews — the
    // overlays mount per-exhibit (keyed by src) and only after the
    // image's own load event.
    expect(lightbox).toContain("imgLoaded");
    expect(lightbox).toContain("onLoad={() => setImgLoaded(true)}");
    expect(lightbox).toContain("App views");
    // Click-to-expand on the captures (the hover hint + touch chip) —
    // the suite's VegaAppShot owns it now (the hero card is retired).
    expect(appShot).toContain("onExpand");
    expect(appShot).toContain("ExpandHint");
    expect(vegaHero).not.toContain("ExpandHint");
    // The suite keeps its R42 exhibit selector (aria-pressed) — the
    // lightbox is additive, not a replacement.
    expect(vegaSuite).toContain("aria-pressed={shot === i}");
  });

  it("R78: the preview refines — hint zones, the See All pill, page-order gallery, load-gated overlays", () => {
    // Owner spec 2026-11-22: (1) teammate badges restricted to the
    // preview context, never floating over loading/swapped previews;
    // (2) subtle hover hints on the key zones + a clean expand control
    // + page-order navigation under a section label; (3) the See All
    // pill on the workflow tabs + a lawyer-grade DraftPro document.
    // R80 REWORK: the hover model replaces the capture-foot pill — see
    // the R80 block below; this block pins what survives (See All,
    // page-order gallery, load-gating, the exhibit vocabulary).
    const hotspots = read("src", "sites", "vega", "sections", "DashboardHotspots.tsx");
    const suite = read("src", "sites", "vega", "sections", "VegaSuite.tsx");
    const appShotSrc = read("src", "sites", "vega", "sections", "VegaAppShot.tsx");
    // The zones keep their vocabulary (Recent Matters, Firm Tasks, the
    // firm calendar, the main menu) — now as R80 hover zones.
    expect(hotspots).toContain("ZONES");
    expect(hotspots).toContain("Recent Matters");
    expect(hotspots).toContain("Firm Tasks");
    expect(hotspots).toContain("The firm calendar");
    expect(hotspots).toContain("Main menu");
    // The See All pill on the tab bar opens the page-ordered gallery.
    expect(suite).toContain("See All");
    expect(suite).toContain("PAGE_GROUPS");
    expect(suite).toContain("pageIndexOf");
    // The gallery walks the app's page order: Overview → Matters → Tasks
    // → Documents → Contacts → Financials → Team.
    expect(suite).toContain("id: 'overview'");
    expect(suite).toContain("id: 'financials'");
    expect(suite).toContain("id: 'contacts'");
    // VegaAppShot keys + load-gates the presence overlay per exhibit.
    expect(appShotSrc).toContain("key={`collab-${src}`}");
    expect(appShotSrc).toContain("imgLoaded");
  });

  it("R80: the interactive preview — hover-highlight + gray-out-the-rest, floating hints, monikers on hover, the flippable calendar, See All home", () => {
    // Owner spec 2026-11-22 (verbatim shape): "the user could hover over
    // areas and those areas would be highlighted… the rest would be
    // grayed out… I expected, say for instance, you hover over the
    // monikers, then the monikers look just like this, the way they look
    // now… it would make sense if there were floating explanations
    // rather than what's at the bottom… The calendar should be
    // flippable… take this and then put it inside the See All space…
    // it could be larger and the user can hover over things and get
    // info on them."
    const hotspots = read("src", "sites", "vega", "sections", "DashboardHotspots.tsx");
    const lightbox = read("src", "sites", "vega", "sections", "AppShotLightbox.tsx");
    const collab = read("src", "sites", "vega", "sections", "CollabPresence.tsx");
    // THE HOME: the preview lives ONLY in the lightbox's Dashboard
    // exhibit (moved off the hero card); the dashboard frame renders
    // LARGER than the inspection exhibits.
    expect(lightbox).toContain("isInteractive");
    // R81: the stage is WIDTH-driven (fit = min(94vw, (100dvh − ~180px) ×
    // 1.6)) and carries a FIT ↔ 1:1 toggle — the expand that actually
    // expands (native logical width, scrollable + drag-pannable stage).
    expect(lightbox).toContain("width: '1440px'");
    expect(lightbox).toContain("calc((100dvh - 175px) * 1.6)");
    expect(lightbox).toContain("setZoom((z) => (z === 'fit' ? 'full' : 'fit'))");
    expect(lightbox).toContain("cursor-grab");
    expect(lightbox).toContain("imgLoaded && current.src");
    expect(lightbox).not.toContain("<CollabPresence");
    // Non-dashboard exhibits are CLEAN captures — the monikers can never
    // float over a view they don't belong on (the DraftPro title bug).
    expect(vegaHero).not.toContain("<CollabPresence");
    expect(vegaHero).not.toContain("<DashboardHotspots");
    // THE HOVER MODEL: a zone keeps its normal colour inside the soft
    // ring while the dim veil (a 200cqw shadow-spread from the zone's
    // rect) grays out everything else.
    expect(hotspots).toContain("boxShadow: '0 0 0 200cqw rgba(2, 6, 23, 0.55)'");
    expect(hotspots).toContain("Z_CLASS.captureDim");
    // THE FLOATING HINTS: each zone's explanation floats beside it
    // (Z_CLASS.captureHintNote), replacing the capture-foot pill.
    expect(hotspots).toContain("Z_CLASS.captureHintNote");
    expect(hotspots).not.toContain("Interactive preview — click around");
    expect(hotspots).not.toContain("setInteracted");
    // THE ZONES: workspace chip,
    // profile, the presence gap, the Aloa orb, the nav rail, the three
    // stat cards (Active Matters · Overdue Tasks · Outstanding
    // Invoices), Recent Matters, Firm Tasks, the calendar.
    expect(hotspots).toContain("The practice at a glance");
    expect(hotspots).toContain("Active matters, overdue tasks and outstanding invoices");
    // AUDIT REMEDIATION P1-8 (2026-12-18): the workspaces tooltip no longer
    // attributes the capability to the Enterprise plan — the tier definition
    // (constants/tiers.ts) carries no workspaces entitlement; switching is
    // identity-based, not plan-gated.
    expect(hotspots).not.toContain("ride the Enterprise plan");
    expect(hotspots).toContain("Click to switch");
    // SIMPLIFY S1: the public tooltip no longer names the internal-only brand.
    expect(hotspots).not.toContain("Enterprise and Komplete plans");
    // THE GEOMETRY FIX: R78 converted % of image height to cqw by ×1.6
    // — the INVERSE of the correct ×0.625; the zones rendered ~2.6× too
    // low and clipped off-frame (verified live). R80 re-measures and
    // pins the correct frame math (frame = 100cqw × 62.5cqw).
    expect(hotspots).toContain("frame 100 × 62.5");
    expect(hotspots).not.toContain("const s = (v: number)");
    // THE MONIKERS, ALWAYS VISIBLE (2026-11-22 owner direction: "do
    // NOT hide interactive hotspot/badge elements until the mouse
    // hovers over them"): CollabPresence keeps its quiet-chrome
    // contract (revealed defaults true) and the preview NEVER hides the
    // stack — hovering it fires the spotlight (dim veil + floating
    // hint) via onHoverChange, exactly like every other zone.
    expect(collab).toContain("revealed = true");
    expect(collab).toContain("revealed ? 'opacity-100' : 'opacity-0'");
    expect(hotspots).not.toContain("revealed={hoverZone === 'presence'}");
    expect(hotspots).toContain("onHoverChange={(h) => setHoverZone((prev) => (h ? 'presence'");
    // THE VISIBLE-AT-REST MARKERS: every zone wears a soft dashed
    // indigo outline at rest (never hidden until hover), sharpening to
    // the solid ring + wash on hover/focus (the R80 hide-at-rest model
    // is retired).
    expect(hotspots).toContain("border-2 border-dashed border-indigo-500/70");
    expect(hotspots).toContain("group-hs:hover:border-solid");
    // THE PER-DATE CALENDAR (2026-11-22: "make dates interactive so
    // clicking a date flips/toggles it to reveal that date's
    // schedule/event info"): every November date is its own button over
    // the capture's month cells; the flip shows THAT date's day view —
    // the marked dates (2 · 6 · 11 · 14) carry the firm's diary, empty
    // dates open an honest clear day (the R80 single fixed-day flip is
    // retired).
    expect(hotspots).toContain("calendarFlipped");
    expect(hotspots).toContain("NOV_GRID");
    expect(hotspots).toContain("NOV_SCHEDULE");
    expect(hotspots).toContain("setSelectedDate(date); setCalendarFlipped(true)");
    expect(hotspots).toContain("[transform-style:preserve-3d]");
    expect(hotspots).toContain("Back to the month");
    expect(hotspots).toContain("reminders fired 7 · 3 · 1 days out");
    expect(hotspots).toContain("novWeekday");
  });

  it("R71: the presence stack is quiet chrome — no hover pop, no highlight plate", () => {
    // Owner direction (verbatim shape): the multi-users-logged-in
    // monikers were "over highlighted — it should just be seen as
    // visible and not highlighted or highlightable." The R69 hover pop
    // (scale 1.55, growing over the bell) and the soft white plate
    // behind the enlarged stack RETIRE; the avatars render statically
    // in the measured header gap at every scale. The click-to-roster
    // dropdown survives untouched — clicking is not highlighting, and
    // the keyboard focus ring stays (WCAG 2.4.7).
    const collab = read("src", "sites", "vega", "sections", "CollabPresence.tsx");
    expect(collab).not.toContain("hover:scale-[1.55]");
    expect(collab).not.toContain("focus-visible:scale-[1.55]");
    expect(collab).not.toContain("bg-white/85");
    expect(collab).not.toContain("transition-transform");
    // Still a quiet click target: the roster dropdown survives.
    expect(collab).toContain("data-collab-trigger");
    expect(collab).toContain('aria-haspopup="menu"');
    expect(collab).toContain("Send direct message to");
  });

  it("R74: the dashboard capture becomes a mini demo — hotspots answer clicks, the roster writes messages", () => {
    // Owner direction: "let's have a situation where we're able to have a
    // lot of interactivity brought into that little thing so that users
    // can have an idea and understanding of what could be done… the
    // thing with being able to… message people directly… maybe you can
    // even select multiple people so that you can create a group
    // message." The capture stays a REAL screenshot; the app's own
    // interactive furniture is overlaid where it already lives. R80
    // moves the whole preview into the lightbox (See All) — see the R80
    // block — but the three click hotspots and their menus survive.
    const hotspots = read("src", "sites", "vega", "sections", "DashboardHotspots.tsx");
    const collab = read("src", "sites", "vega", "sections", "CollabPresence.tsx");
    // Wired into the lightbox's dashboard exhibit ONLY (R80: the hero
    // card is a clean capture).
    expect(vegaHero).not.toContain("<DashboardHotspots");
    const lightbox = read("src", "sites", "vega", "sections", "AppShotLightbox.tsx");
    expect(lightbox).toContain("DashboardHotspots");
    expect(lightbox).toContain("'/assets/landing/app/dashboard.jpg'");
    // The three hotspots, over the real pixels: the workspace chip
    // (multi-workspace + join code), your own profile (the user menu),
    // and the Aloa orb (the mini exchange).
    expect(hotspots).toContain("Connect New Workspace");
    expect(hotspots).toContain("Join workspace");
    expect(hotspots).toContain("Lock Workspace");
    expect(hotspots).toContain("Ask Aloa");
    expect(hotspots).toContain("ALOA_REPLIES");
    // R80: the profile zone sits right of the presence gap (the stack
    // owns x 85.9–91.5%) so the two triggers never fight.
    expect(hotspots).toContain("left: '91.0cqw'");
    // The presence roster composes REAL messages in preview: DM for one,
    // group for several, delivered with the app hand-off.
    expect(collab).toContain("New group message");
    expect(collab).toContain("Inside Vega this thread lives in Messages");
  });

  it("R74: the app's presence stack messages people for real — DM one, group several", () => {
    // Owner direction: "do we have this in the app? I don't think we do,
    // and if we don't, we need to have it immediately. So make sure it
    // actually works as a system." The header's PresenceAvatars becomes
    // a messaging surface wired to the real conversation system.
    const presence = read("src", "components", "ui", "PresenceAvatars.tsx");
    // Click an avatar (or roster row) → the DM form, pre-addressed.
    expect(presence).toContain("openModal('newDirectMessage', null, { recipientId: memberId })");
    // Tick several → the same form in group mode with members preselected.
    expect(presence).toContain("initialMode: 'group'");
    expect(presence).toContain("initialMemberIds");
    // The form honours the prefill: mode + members arrive preselected.
    const form = read("src", "components", "forms", "NewDirectMessageForm.tsx");
    expect(form).toContain("initialContext?.initialMode === 'group'");
    expect(form).toContain("new Set(initialContext?.initialMemberIds ?? [])");
    // BOTH modal renderers pass the context through (ModalLayer — UX-01:
    // THE pipeline, the legacy ModalManager is deleted — and DockedModal
    // each render this form).
    const modalLayer = read("src", "overlays", "layers", "ModalLayer.tsx");
    const dockedModal = read("src", "components", "modals", "DockedModal.tsx");
    expect(modalLayer).toContain("<NewDirectMessageForm users={coreState.users} onClose={closeModal} initialContext={modalContext} />");
    expect(dockedModal).toContain("<NewDirectMessageForm users={coreState.users} onClose={closeModal} initialContext={modalContext} />");
  });

  it("2026-11-22 + 2026-11-25 Stage 2C: the Matters callouts, the status-grouped task board, the multi-assignee stacks and the always-visible close X", () => {
    // Owner direction (verbatim shape): "extend interactive highlightable
    // feature callouts — explaining what each feature does and its
    // practical benefit to a law firm — to Matters as well, rather than
    // limiting highlights/explanations to Dashboard"; "Remove redundant
    // Task list alongside Task board and render Task Board as a true
    // Kanban board view instead of a list. On Team Tasks, ensure tasks
    // can visibly show multiple assignees… using overlapping avatars in
    // the Assigned column"; and the close X beside Fit/1:1 must be
    // "clearly visible at all times — not invisible until hovered".
    // 2026-11-25 (Stage 2C): the in-app Tasks view retired its board for
    // drag-and-drop reliability and renders a status-grouped list — the
    // landing exhibit and copy now mirror THAT presentation, and no
    // marketing surface may claim a Kanban view anymore.
    const matters = read("src", "sites", "vega", "sections", "MattersHotspots.tsx");
    const board = read("src", "sites", "vega", "sections", "TaskBoardPreview.tsx");
    const lightbox = read("src", "sites", "vega", "sections", "AppShotLightbox.tsx");
    const suite = read("src", "sites", "vega", "sections", "VegaSuite.tsx");
    // MATTERS gains the Dashboard's engine: zones, the dim veil, the
    // floating hints — the matters story (New matter, filters, search,
    // stage-tagged cards, co-counsel, the detail pane, Aloa).
    expect(matters).toContain("ZONES");
    expect(matters).toContain("Open a matter in seconds");
    expect(matters).toContain("Stage-tagged files");
    expect(matters).toContain("Counsel on every file");
    expect(matters).toContain("The file, one click deep");
    expect(matters).toContain("boxShadow: '0 0 0 200cqw rgba(2, 6, 23, 0.55)'");
    expect(matters).toContain("ZoneRing");
    expect(lightbox).toContain("MattersHotspots");
    expect(lightbox).toContain("'/assets/landing/app/matters-ledger.jpg'");
    // THE STATUS-GROUPED TASK LIST (Stage 2C): sections stacked in reading
    // order, rows advancing one status on click, the matter chips, due
    // dates, priority pills and assignee stacks — and no Kanban-view
    // claims or column layouts on the landing surfaces (the board words
    // surviving in TaskBoardPreview's doc comment are the OWNER'S original
    // direction quote, not marketing copy).
    expect(board).toContain("NEXT_STATUS");
    expect(board).toContain("Grouped by status");
    expect(board).toContain("In Progress");
    expect(board).toContain("flex flex-col gap-[0.9cqw]");
    expect(board).not.toContain("TRUE KANBAN");
    expect(board).not.toContain("grid-cols-3");
    expect(suite).not.toMatch(/kanban/i);
    expect(lightbox).not.toMatch(/kanban/i);
    // THE MULTI-ASSIGNEE STACKS: the Assigned column renders one ringed
    // circle per assignee, overlapped (the app model carries
    // assignedUsers[] — this is the real behaviour, Preview-chipped).
    expect(board).toContain("AssigneeStack");
    expect(board).toContain("ring-2 ring-white");
    expect(board).toContain("All Users · ");
    expect(board).toContain("Preview");
    // WIRED into both seats: the gallery exhibits and the suite panel
    // (compact), with the redundant Task list retired. TASTE PASS
    // 2026-12-12: the exhibits' museum-captions retired with the rest —
    // the selector chips (Task board / Team tasks) carry the labels.
    expect(suite).toContain("preview: 'taskboard'");
    expect(suite).toContain("preview: 'teamtasks'");
    expect(suite).toContain("TaskBoardPreview");
    expect(suite).toContain("label: 'Task board'");
    expect(suite).toContain("label: 'Team tasks'");
    expect(suite).not.toContain("caption:");
    expect(suite).not.toContain("label: 'Task list'");
    expect(lightbox).toContain("TaskBoardPreview");
    expect(lightbox).toContain("current.preview");
    // THE CLOSE X: a clearly visible chip at all times (the same
    // white-glass treatment as Fit/1:1 and the prev/next arrows).
    expect(lightbox).toContain("bg-white/10 border border-white/20 text-white hover:bg-white/20 hover:text-white");
    // The zoom toggle stays a capture-only affordance (the HTML previews
    // scale with the stage; 1:1 would be a no-op on them).
    expect(lightbox).toContain("{isCapture && (");
  });

  it("R74: the 'live shot' labelling retires — a live shot is shown, never captioned as one", () => {
    // Owner direction: "There's no need to be writing live shots
    // everywhere. If you have a live shot, just show it. Don't be
    // mentioning live shot. It looks weird and unprofessional." The
    // LIVE CAPTURE caption prefixes, the 'Live site' badge and the
    // 'Live inbox' label all retire; the captions keep describing what
    // the screen IS.
    const vegaSuite = read("src", "sites", "vega", "sections", "VegaSuite.tsx");
    const vegaWhy = read("src", "sites", "vega", "sections", "VegaWhyNigeria.tsx");
    const atriumReceipt = read("src", "sites", "atrium", "sections", "AtriumReceipt.tsx");
    const lightbox = read("src", "sites", "vega", "sections", "AppShotLightbox.tsx");
    const tour = read("src", "components", "marketing", "SystemTour.tsx");
    for (const src of [vegaHero, vegaSuite, vegaWhy, atriumReceipt, lightbox]) {
      expect(src).not.toContain("LIVE CAPTURE");
      expect(src).not.toContain("Live capture");
    }
    expect(lightbox).not.toContain("· Live capture");
    expect(tour).not.toContain("'Live site'");
    expect(tour).not.toContain("Live inbox");
    // The tour's badge is optional now — public pages carry none.
    expect(tour).toContain("badge?: string");
  });

  it("2026-11-25: the false demo funnel is retired — no demo-access modal, no lead-capture hand-off", () => {
    // The LeadCaptureModal ("Access Interactive Demo", the Vega | Atrium
    // toggle, "Start Exploring Now") is DELETED. Its production behavior
    // was the bait-and-switch the owner killed: "Pick a product, drop your
    // work email, and step inside the full suite" promised an interactive
    // demo, then handed the visitor to the signup modal with a toast saying
    // the demo "runs with our team". Get Started now opens the product-
    // scoped signup directly.
    let modalExists = true;
    try { read("src", "components", "modals", "LeadCaptureModal.tsx"); } catch { modalExists = false; }
    expect(modalExists).toBe(false);
    expect(vegaSite).not.toContain("leadCapture");
    expect(appIndex).not.toContain("openModal('leadCapture'");
    // The modal type, registry entry and title mapping are gone too —
    // nothing can open the retired surface.
    const types = read("src", "types.ts");
    expect(types).not.toContain("'leadCapture'");
    const registry = read("src", "overlays", "registry", "modalRegistry.tsx");
    expect(registry).not.toContain("LeadCaptureModal");
    const uiContext = read("src", "contexts", "UIContext.tsx");
    expect(uiContext).not.toContain("Demo Access");
    // The signup funnel itself carries no demo promises.
    const signup = read("src", "components", "auth", "Signup.tsx");
    expect(signup).not.toContain("interactive demo");
    expect(signup).not.toContain("Start Exploring");
  });

  it("R64: the portal logins follow the rebrand — Vega indigo, Atrium yellow", () => {
    // The portal captures on the tour show these surfaces; they wore the
    // pre-rebrand registers (an amber VEGA badge, a violet ATRIUM badge,
    // green/amber CTAs). Now: the product marks at badge scale, the
    // product registers for links/focus/CTAs.
    const clientPortal = read("src", "components", "portal", "ClientPortalLogin.tsx");
    expect(clientPortal).toContain("VegaMark");
    expect(clientPortal).toContain("text-indigo-300");
    // the amber VEGA badge is retired (the remaining amber uses are the
    // functional invite/inactive banners, not brand)
    expect(clientPortal).not.toContain("uppercase tracking-tight text-amber-500");
    expect(clientPortal).toContain("bg-indigo-500/10"); // the ambient glow
    expect(clientPortal).toContain("to-[#1E3A8A]"); // the sign-in CTA
    const tenantPortal = read("src", "components", "portal", "TenantPortalLogin.tsx");
    expect(tenantPortal).toContain("AtriumMark");
    expect(tenantPortal).toContain("text-yellow-400");
    expect(tenantPortal).not.toContain("text-violet-400");
    expect(tenantPortal).toContain("bg-yellow-500/10"); // the ambient glow
    expect(tenantPortal).toContain("from-yellow-400 to-yellow-500"); // the CTA
  });

  it("R64: the SystemTour accents follow the rebrand — Vega indigo, Atrium yellow, Woosh sky", () => {
    // The tour player still carried the retired registers (amber for
    // Vega, emerald for Atrium, a near-Vega indigo for Woosh). The R60
    // registers: Vega indigo #4F46E5, Atrium yellow #EAB308 (the Stepped
    // Stack's tile), Woosh sky (matching the portfolio rows), Kozy green.
    expect(tour).toContain("vega: { hex: '#4F46E5'");
    expect(tour).toContain("atrium: { hex: '#EAB308'");
    expect(tour).toContain("woosh: { hex: '#0EA5E9'");
    expect(tour).toContain("kozy: { hex: '#16A34A'");
    expect(tour).not.toContain("vega: { hex: '#D97706'");
    expect(tour).not.toContain("atrium: { hex: '#059669'");
  });

  it("R40: the fake ALOA chat mockup is retired — the band carries REAL captures (R40)", () => {
    // Owner direction (R40): "we don't need that fake version of ALOA —
    // let's have the actual live captures... ALOA can draw out... an
    // extra modal that slides out." Old expectation (R39): the evening
    // exchange chat card (ALOA · Online, IKD/1287/2026, "home for dinner
    // by 6:15") lived beside the live capture. New expectation: the
    // hand-built chat is gone; the band shows two screenshots of the
    // shipping app — ALOA over the workspace, and the draw-out (a tool
    // call opening the New Contact form drawer).
    expect(vegaAIDrafting).not.toContain("ALOA · Online");
    expect(vegaAIDrafting).not.toContain("IKD/1287/2026 — Okafor v Meridian Logistics");
    expect(vegaAIDrafting).not.toContain("EveningExchange");
    expect(vegaAIDrafting).not.toContain("home for dinner");
    // R80: the two ALOA exhibit captures are REMOVED from the band
    // (owner: "Now just below that there are two images. Get rid of
    // those images.") — the section closes on the three pillars.
    expect(vegaAIDrafting).not.toContain("/assets/landing/app/vega-aloa.jpg");
    expect(vegaAIDrafting).not.toContain("/assets/landing/app/vega-aloa-drawout.jpg");
    expect(vegaAIDrafting).not.toContain("VegaAppShot");
    expect(vegaAIDrafting).not.toContain("LIVE CAPTURE");
    // The pullout demos stay (owner: "the demos should appear a little
    // further down"): the deadline computer, the drafting studio, the
    // 7·3·1 cadence — the instruments, in miniature.
    expect(vegaAIDrafting).toContain("the instruments, in miniature");
    expect(vegaAIDrafting).toContain("The deadline computer");
    expect(vegaAIDrafting).toContain("The drafting studio");
    expect(vegaAIDrafting).toContain("7 · 3 · 1 cadence");
    // 2026-13-12 (the claims-cleanup chunk): the ledger now runs the REAL
    // deadline engine (computeServiceDeadlines from src/legal/cprWindows.ts)
    // instead of hard-coded rows — the section imports the engine and the
    // verified citation strings (e.g. "Order 17 Rule 1(2) of the High
    // Court of Lagos State (Civil Procedure) Rules 2019") are asserted in
    // the cprWindows unit tests, not duplicated into the page source.
    expect(vegaAIDrafting).toContain("computeServiceDeadlines");
  });

  it("R40: the stat-chip row and the mono index line are both retired", () => {
    // Old expectation: VegaIndexLine replaced the shared stat-chip row.
    // New expectation (R40 simplification): the index line is retired
    // entirely — its claims (NDPA 2023, TLS 1.3) live in VegaCredentials
    // and the footer. No rounded stat cards on /vega either.
    expect(vegaSite).not.toContain("VegaIndexLine");
    expect(vegaSuite).not.toContain("VEGA_STATS");
  });

  it("R56: the suite is ONE consolidated interactive hub — four tabs, live captures (R38/R42 kept)", () => {
    // Owner direction: "Combine Matter Management, Smart Document/DraftPro
    // Drafting, Time & Billing, and Team Workflows into a single
    // interactive hub." The R42 per-entry index folds into a tabbed
    // surface: four tabs, each with REAL captures (R28 kept: "use stuff
    // from the app so we are not showing false images") and a capture
    // selector so a visitor can page the exhibits.
    expect(vegaSuite).toContain('id="suite"');
    // R80: the eyebrow pill is gone (owner: "look at that pill that
    // says the court suite. Get rid of it") — the heading leads.
    expect(vegaSuite).not.toContain(">The Core Suite<");
    expect(vegaSuite).toContain("One workspace.");
    expect(vegaSuite).toContain("Matter Management");
    expect(vegaSuite).toContain("Smart Documents & DraftPro");
    expect(vegaSuite).toContain("Time & Billing");
    expect(vegaSuite).toContain("Team Workflows");
    // The light register: slate-50 ground, white exhibits, indigo active
    // tabs — never the old espresso language.
    expect(vegaSuite).toContain("bg-slate-50");
    expect(vegaSuite).toContain("text-slate-900");
    expect(vegaSuite).toContain("bg-indigo-600");
    expect(vegaSuite).not.toContain("bg-vega-night");
    expect(vegaSuite).not.toContain("bg-vega-ink");
    expect(vegaSuite).not.toContain("text-vega-night");
    // The captures are the real product, honestly captioned — the
    // matters ledger, contacts, the editor, the vault, research, the
    // calendar, matter notes, billing, analytics and the bank-transfer
    // invoice. 2026-11-22: the redundant flat-list task exhibit is
    // RETIRED (owner: "remove redundant Task list alongside Task board")
    // and the task exhibits render as interactive previews instead —
    // see the 2026-11-22 Kanban block.
    expect(vegaSuite).toContain("/assets/landing/app/matters-ledger.jpg");
    expect(vegaSuite).toContain("/assets/landing/app/tasks-status.jpg");
    expect(vegaSuite).not.toContain("/assets/landing/app/tasks-flat.jpg");
    expect(vegaSuite).toContain("/assets/landing/app/contacts.jpg");
    expect(vegaSuite).toContain("/assets/landing/app/editor-r81.jpg");
    expect(vegaSuite).toContain("/assets/landing/app/research.jpg");
    expect(vegaSuite).toContain("/assets/landing/app/tasks-team.jpg");
    expect(vegaSuite).toContain("/assets/landing/app/calendar.jpg");
    expect(vegaSuite).toContain("/assets/landing/app/matter-notes.jpg");
    expect(vegaSuite).toContain("/assets/landing/app/billing.jpg");
    expect(vegaSuite).toContain("/assets/landing/app/analytics.jpg");
    expect(vegaSuite).toContain("/assets/landing/app/invoice-bank.jpg");
    expect(vegaSuite).not.toContain("LIVE CAPTURE");
    // R42 kept and REWORKED (2026-12-12, the four-chunk strobe brief): the
    // rail still speaks hover+click, but hover is now HOVER INTENT —
    // entering an arm starts a 160ms dwell (armHoverIntent), leaving
    // cancels (clearDwell), a click commits instantly (commitStage, which
    // also cancels the pending dwell). The old instant
    // onMouseEnter-switch that strobed on pass-throughs/scroll crossings
    // is retired; the exhibits page through a selector (aria-pressed) and
    // the stage/exhibit swaps cross-fade (keyed animate-fade-in).
    expect(vegaSuite).toContain("onMouseEnter={() => armHoverIntent(i)}");
    expect(vegaSuite).toContain("onClick={() => commitStage(i)}");
    expect(vegaSuite).toContain("onMouseLeave={clearDwell}");
    expect(vegaSuite).toContain("dwellTimer");
    expect(vegaSuite).not.toContain("onMouseEnter={() => onActivate(i)}");
    expect(vegaSuite).toContain("aria-pressed={shot === i}");
    expect(vegaSuite).not.toContain("intake to judgment");
  });

  it("pricing surfaces follow the 2026-12-22 commercial reset (supersedes R21 for Atrium)", () => {
    // R21 (2026-10-12) retired the shared rate cards. The owner's commercial
    // reset (2026-12-22) reinstated ATRIUM'S OWN pricing band — restored from
    // the pre-R21 component and rebuilt on the canonical matrix — while
    // Vega's R56 pricing band stays, the old SHARED PricingSection stays
    // deleted, and the hub stays tier-free.
    // The retired shared section stays retired everywhere.
    expect(surfaces).not.toContain("VegaPricingLedger");
    expect(surfaces).not.toContain("PricingSection");
    // The hub and the company landing stay tier-free — pricing lives on the
    // product pages only.
    for (const tier of ["Most Popular", "Start Growth", "Start Pro Trial"]) {
      expect(hub).not.toContain(tier);
      expect(landing).not.toContain(tier);
    }
    // Atrium's pricing band: Atrium-owned file, matrix-fed, annual-first.
    expect(atriumSite).toContain("AtriumPricing");
    expect(atriumSite).toContain("from './sections/AtriumPricing'");
    // SIMPLIFY S1 (owner decision 2026-12-18): the Komplete cross-sell is
    // removed from the public Vega site; the bespoke-systems cross-sell
    // survives with its verbatim copy.
    expect(vegaFinalCTA).not.toContain("Are you a Real Estate Lawyer?");
    expect(vegaFinalCTA).not.toContain("Explore Komplete");
    expect(vegaFinalCTA).toContain("Custom Automations");
    expect(vegaFinalCTA).toContain("Contact Sales");
    // R26 The Warm Chambers: pill CTAs (LawPavilion's capsule buttons),
    // rounded-2xl cross-sell cards — never the old square/radius-3 looks.
    expect(vegaFinalCTA).toContain("rounded-full");
    expect(vegaFinalCTA).toContain("rounded-2xl");
    expect(vegaFinalCTA).not.toContain("rounded-3xl");
    expect(vegaFinalCTA).not.toContain("rounded-sm");
  });

  it("R40: the procedure schedule is retired (page simplified)", () => {
    // Old expectation: VegaProcedure carried id="howItWorks", the Matter
    // Ingestion Wizard and DraftPro steps. New expectation (R40
    // simplification): the band and its nav item are gone; the suite and
    // the pullouts carry the how-it-works story.
    expect(vegaSite).not.toContain("VegaProcedure");
    expect(vegaSite).not.toContain("howItWorks");
  });

  it("R56: the FAQ folds into the pricing band as a compact accordion", () => {
    // The standalone FAQ band is retired in the consolidation; the
    // load-bearing answers ride the pricing band (the cost answer keeps
    // the refund promise — pinned by refunds.test.ts too).
    expect(vegaFAQ).toContain("Questions? Answered.");
    expect(vegaFAQ).not.toContain("bg-vega-ink");
    expect(vegaFAQ).toContain("divide-y divide-slate-200/80");
    expect(vegaFAQ).toContain("Vega for law firms");
    // R21 (kept, scoped to the FAQ copy): no tier names in the answers
    // (the tier CARDS above them legitimately carry the tier labels).
    const faqBlock = vegaFAQ.slice(vegaFAQ.indexOf("const FAQS"), vegaFAQ.indexOf("const CARD_BASE"));
    expect(faqBlock).not.toContain("Growth");
    expect(faqBlock).not.toContain("all tiers");
    // The money-back guarantee promise survives on the cost question.
    expect(vegaFAQ).toContain("How much does Vega cost?");
    expect(vegaFAQ).toContain("30-day money-back guarantee");
  });

  it("2026-11-23: the pricing cards render the no-repetition baseLine model", () => {
    // Owner direction: "It should just be something like everything in
    // Growth, Growth, and then the other extra things… there's no need to
    // repeat Aloa Vox multiple times." Every card above Free carries the
    // tier below it wholesale (a distinct baseLine row) and lists only
    // its additions; the three surfaces that render the matrix (landing
    // pricing band, in-app subscription page, signup onboarding wizard)
    // all render the baseLine row.
    expect(vegaFAQ).toContain("{t.baseLine && (");
    expect(vegaFAQ).toContain("{t.baseLine}");
    const subSettings = read("src", "components", "settings", "SubscriptionSettings.tsx");
    expect(subSettings).toContain("baseLine={tier.baseLine}");
    expect(subSettings).toContain("{baseLine && (");
    const wizard = read("src", "components", "modals", "OnboardingWizard.tsx");
    expect(wizard).toContain("{tier.baseLine && (");
    // The user-limit chips on the in-app cards match the matrix (the old
    // copy had drifted: Growth said 3 users, Pro said 10).
    expect(subSettings).toContain("userLimit: 'Up to 5 Users'");
    expect(subSettings).toContain("userLimit: 'Unlimited Users'");
  });

  it("2026-11-23: ALOA Vox is sold on the Pro card — every surface says Pro, none says Growth", () => {
    // Owner direction: "Aloa Vox should now be in Pro. It should be in
    // Pro, not in Growth anymore." The pricing matrix carries the Vox
    // line on the Pro tier only (pinned in vegaTiersDraftPro.test.ts);
    // the landing band, the quick-capture upsell and the app's locked
    // mic copy all name Pro.
    const tiersSrc = read("src", "constants", "tiers.ts");
    expect(tiersSrc).toContain("Everything in Growth, plus:");
    const vegaVox = read("src", "sites", "vega", "sections", "VegaVox.tsx");
    expect(vegaVox).toContain("Pro plan and above");
    expect(vegaVox).not.toContain("Growth plan and above");
    const upsell = read("src", "components", "quickcapture", "VoxUpsellModal.tsx");
    expect(upsell).toContain("Available on Pro and above.");
    expect(upsell).toContain("requestedPlan: SubscriptionPlan.Pro");
    expect(upsell).not.toContain("requestedPlan: SubscriptionPlan.Growth");
    const quickCapture = read("src", "components", "quickcapture", "QuickCaptureView.tsx");
    expect(quickCapture).toContain("Available on Pro and above");
    // The suite band's Vox feature card carries the same tier truth.
    expect(vegaSuite).toContain("Pro tier and above");
    expect(vegaSuite).not.toContain("Growth tier and above");
  });

  it("credentials fold the trust badges into a mono colophon (no chip strip)", () => {
    // 2026-11-22 claims audit: "NDPA 2023 Compliant" overstated a
    // certification nobody issued — the honest house phrasing (hub,
    // legal pages) is "aligned"; encryption is enforced at the
    // infrastructure layer.
    expect(vegaCredentials).toContain("NDPA 2023-aligned");
    expect(vegaCredentials).toContain("TLS 1.3");
    expect(vegaCredentials).toContain("encrypted at rest");
  });
});

describe("Atrium rebrand — 'The Well-Kept Estate' register on /atrium", () => {
  it("the photography-led hero and signature sections are wired in", () => {
    expect(atriumSite).toContain("import { AtriumHero } from './sections/AtriumHero'");
    expect(atriumSite).toContain("import { AtriumReceipt } from './sections/AtriumReceipt'");
    expect(atriumSite).toContain("import { AtriumEstate } from './sections/AtriumEstate'");
    expect(atriumSite).toContain("import { AtriumSentryPass } from './sections/AtriumSentryPass'");
    expect(atriumSite).toContain("<AtriumEstate />");
    expect(atriumSite).toContain("<AtriumReceipt />");
    expect(atriumSite).toContain("<AtriumSentryPass />");
  });

  it("hero CTAs carry the atrium emerald tone, not the moss ramp", () => {
    expect(atriumSite).toContain('tone="atrium"');
    expect(atriumSite).toContain("eyebrow={'Atrium · Built by PracticePro'}");
  });

  it("the old cycling-screenshot hero is retired", () => {
    expect(surfaces).not.toContain("const HomeSection");
    expect(surfaces).not.toContain("atrium-hero-1.jpg");
  });

  it("the AI band is anchorable and the body carries the atrium hook", () => {
    expect(atriumAI).toContain('id="ai-capabilities"');
    // P0: the body-class machinery moved to shared/useSiteChrome.ts, parametrised
    // by the site's product instead of the old onAtrium boolean.
    expect(sharedChrome).toContain("body.classList.toggle('on-atrium-page', product === 'atrium')");
  });

  it("no dark bands on /atrium: AI capabilities and the final CTA go light", () => {
    // Pass B: both bands are Atrium-owned files painting sage — no
    // bg-slate-900 band, no vega ink, anywhere on the atrium page.
    // (The regex allows slate-900 at hover opacities like
    // hover:bg-slate-900/5 — a tint, not a band.)
    const darkBand = /bg-slate-900(?![-\w/])/;
    expect(atriumAI).not.toMatch(darkBand);
    expect(atriumAI).not.toContain("bg-vega-ink");
    expect(atriumAI).toContain("var(--color-sage)");
    expect(atriumFinalCTA).not.toMatch(darkBand);
    expect(atriumFinalCTA).not.toContain("bg-vega-ink");
    expect(atriumFinalCTA).toContain("var(--color-sage)");
    // The old bg-primary-600 band stays retired.
    expect(hub).not.toContain("'bg-primary-600'");
  });
});

describe("Atrium rebrand Pass B — 'The Well-Kept Estate' page-specific sections", () => {
  it("/atrium renders ONLY Atrium-owned sections — zero shared sections, different inventory + order", () => {
    // The shared template is deleted wholesale: no trace of it may return.
    for (const s of [
      "StatsDemarcator",
      "FeaturesSection",
      "TrustBadgesStrip",
      "AICapabilitiesSection",
      "PricingSection",
      "HowItWorksSection",
      "WhyRunOnSection",
      "FAQSection",
      "FinalCTASection",
    ]) {
      expect(hub).not.toContain(`<${s}`);
      expect(hub).not.toContain(`const ${s}`);
    }
    // The atrium composition: 14 bands, this exact order (R21 removed the
    // SCE pricing band; the 2026-12-22 commercial reset RESTORED it as the
    // matrix-fed AtriumPricing band between the attestations and the
    // diaspora callout; 2026-11-23: the diaspora owner callout was promoted
    // from the FAQ into its own band by owner direction).
    // P0 split: the atrium render branch moved verbatim into its own file;
    // bound to the <main> element exactly as the vega pin above.
    const marker = atriumSite.indexOf("<AtriumHero");
    expect(marker).toBeGreaterThan(-1);
    const tail = atriumSite.slice(marker, atriumSite.indexOf("</main>"));
    const order = (tail.match(/<(Atrium[A-Za-z]+)/g) || []).map((t) =>
      t.slice(1)
    );
    expect(order).toEqual([
      "AtriumHero",
      "AtriumStats",
      "AtriumFeatures",
      "AtriumTrust",
      "AtriumAI",
      "AtriumEstate",
      "AtriumReceipt",
      "AtriumSentryPass",
      "AtriumHowItWorks",
      "AtriumWhyRunOn",
      "AtriumPricing",
      "AtriumDiaspora",
      "AtriumFAQ",
      "AtriumFinalCTA",
    ]);
  });

  it("the atrium files never import a vega component (cross-page isolation)", () => {
    for (const src of [atriumStats, atriumFeatures, atriumTrust, atriumAI, atriumHowItWorks, atriumWhyRunOn, atriumFAQ, atriumFinalCTA]) {
      expect(src).not.toContain("sites/vega/");
      expect(src).not.toContain("../../vega/");
      expect(src).not.toContain("VegaHero");
      expect(src).not.toContain("font-vega");
      expect(src).not.toContain("bg-vega-ink");
    }
  });

  it("features are the warm hover-expand grid, not a ruled ledger", () => {
    expect(atriumFeatures).toContain('id="features"');
    // AUDIT REMEDIATION P1.3 (2026-12-18): the rail now sells OUTCOMES, not
    // a category inventory — the outcome-band constant replaces the old
    // category constant, and the specialised remainder lives in a
    // "More capabilities" grid below the story.
    expect(atriumFeatures).toContain("ATRIUM_OUTCOME_BANDS");
    expect(atriumFeatures).toContain("More capabilities");
    expect(atriumFeatures).toContain("landing-card feature-card");
    expect(atriumFeatures).not.toContain("vg-rule-h");
    // Every outcome band is present; the Sentry card carries its own
    // identity and the standalone/add-on explanation.
    for (const outcome of ['Get paid', 'Run the estate', 'Serve residents', 'Access & security']) {
      expect(atriumFeatures).toContain(`outcome: '${outcome}'`);
    }
    expect(atriumFeatures).toContain('Sentry — Visitor Management');
    expect(atriumFeatures).toContain('available standalone');
  });

  it("the SCE pricing band is retired; the FAQ keeps the promise copy de-tiered", () => {
    // R21: pricing tiers are off the marketing pages entirely — the
    // guarantee promise survives in the FAQ's cost answer.
    expect(atriumFAQ).toContain("How much does Atrium cost?");
    expect(atriumFAQ).toContain("30-day money-back guarantee");
    expect(atriumFAQ).not.toContain("all tiers");
    expect(atriumFAQ).not.toContain("Growth and above");
  });

  it("how-it-works stays the warm 3-step tiles", () => {
    expect(atriumHowItWorks).toContain('id="howItWorks"');
    expect(atriumHowItWorks).toContain("Sentry Pass");
    expect(atriumHowItWorks).toContain("rounded-2xl");
  });

  it("the FAQ is light and rounded — no ink band on /atrium", () => {
    expect(atriumFAQ).toContain("Questions? Answered.");
    expect(atriumFAQ).toContain("Atrium for property managers");
    expect(atriumFAQ).toContain("rounded-lg");
    expect(atriumFAQ).not.toContain("bg-vega-ink");
  });

  it("the stat band carries the mono money register on sage", () => {
    expect(atriumStats).toContain("font-mono");
    expect(atriumStats).toContain("var(--color-sage)");
    expect(atriumStats).not.toContain("bg-vega-ink");
  });
});

describe("W3 — honest social proof (P8)", () => {
  it("no invented testimonial personas survive", () => {
    const personas = [
      "Adebayo Ogundimu",
      "Adaeze Nwosu",
      "Chidi Okafor",
      "Tunde Bakare",
      "Funmi Adewale",
      "Emeka Obi",
    ];
    for (const name of personas) {
      expect(hub).not.toContain(name);
    }
  });

  it("no five-star testimonial markup; capability cards instead", () => {
    expect(hub).not.toContain("Star rating");
    expect(hub).not.toContain("M9.049 2.927"); // the deleted star SVG path
    // Pass B: the capability attestations live in the product-owned
    // files — Vega's credentials section, Atrium's why-run-on band.
    expect(vegaCredentials).toContain("Drafted for Nigerian courts");
    expect(atriumWhyRunOn).toContain("WHY_RUN_ON");
    expect(atriumWhyRunOn).toContain("Every state's tenancy law, applied");
  });

  it("2026-11-23 claims audit: no unproven metrics or social-proof counts", () => {
    // Owner direction: do not assert unverified percentages, SLAs or
    // customer counts as measured fact. The Atrium hero's collection
    // rate, the stat band's uptime SLA and unit range, and both final
    // CTAs' "firms/managers who have already switched" are all retired.
    const atriumHero = read("src", "sites", "atrium", "sections", "AtriumHero.tsx");
    expect(atriumHero).not.toContain("98.2");
    expect(atriumHero).not.toContain("collection rate");
    expect(atriumHero).toContain(
      "Automated receipts, demand notices, and reconciliation — from the first rent cycle."
    );
    expect(atriumStats).not.toContain("99.9");
    expect(atriumStats).not.toContain("Uptime");
    expect(atriumStats).not.toContain("∞");
    // AUDIT REMEDIATION P0.5 (2026-12-18), restated 2026-12-22: the stat is
    // the ENFORCED plan ladder from tiers.ts — commercial reset: Starter
    // includes 20 units (cap 35), Pro carries the additional-unit rate to
    // the 500-unit cap, Enterprise is custom beyond.
    expect(atriumStats).toContain("{ value: '20-500', label: 'Units per Portfolio' }");
    expect(atriumStats).toContain("{ value: 'Monitored', label: 'Around the Clock' }");
    expect(vegaFinalCTA).not.toContain("already switched");
    expect(atriumFinalCTA).not.toContain("already switched");
    expect(vegaFinalCTA).toContain("Run a sharper practice — start free, decide in 30 days.");
    expect(atriumFinalCTA).toContain("Run a tighter portfolio — start free, decide in 30 days.");
  });

  it("2026-11-23 claims audit: NDPA phrasing is aligned-safeguards everywhere; no orphan asterisks", () => {
    // "NDPA 2023 Compliant" claims a certification nobody issued; the
    // house phrasing is "NDPA 2023-aligned safeguards". Encryption
    // badges state the fact plainly — no "*" without a footnote.
    for (const src of [hubShell, atriumShell, atriumTrust, atriumStats, atriumAI, atriumFAQ, vegaCredentials, vegaFAQ, vegaSuite]) {
      expect(src).not.toContain("NDPA 2023 Compliant");
      expect(src).not.toContain("NDPA 2023 compliant");
      expect(src).not.toContain("NDPA-COMPLIANT");
      expect(src).not.toContain("Data Compliant");
    }
    expect(hubShell).toContain("NDPA 2023-aligned safeguards · TLS 1.3 in transit · data encrypted at rest, enforced at the infrastructure layer");
    expect(atriumTrust).toContain("NDPA 2023-Aligned Safeguards");
    expect(atriumTrust).not.toContain("at Rest*");
    expect(atriumStats).toContain("{ value: 'NDPA 2023', label: 'Aligned Safeguards' }");
    expect(atriumAI).toContain("NDPA 2023-aligned safeguards");
    expect(atriumFAQ).toContain("NDPA 2023-aligned safeguards");
    // The product footers end cleanly: no cross-sell button, no built-by
    // line, no compliance strip — just the © (mirrors the Vega cleanup).
    expect(atriumShell).not.toContain("Open Vega");
    expect(atriumShell).not.toContain("Vega &amp; Atrium · Built by PracticePro");
    expect(atriumShell).not.toContain("*Encryption provided by infrastructure");
    expect(vegaShell).not.toContain("*Encryption provided by infrastructure");
    expect(atriumShell).toContain("PracticePro Systems Limited, Lagos, Nigeria");
    expect(vegaShell).toContain("PracticePro Systems Limited, Lagos, Nigeria");
    expect(hubShell).toContain("PracticePro Systems Limited, Lagos, Nigeria");
  });

  it("2026-11-23 commercial copy, updated by the 2026-12-22 reset: money-back at CTAs; annual is the primary model", () => {
    // The guarantee no longer hides in the FAQ: it sits directly under
    // the paid plan CTAs. "Annual plans" matches ToS §12.3 (as-of-right
    // on annual; monthly is discretionary) — never "every paid plan".
    expect(vegaFAQ).toContain("30-day money-back guarantee on annual plans");
    expect(vegaFAQ).not.toContain("every paid plan includes a 30-day money-back");
    // The starting-price anchor is DERIVED from the matrix (commercial
    // reset 2026-12-22) — a price change updates this line automatically.
    expect(atriumFinalCTA).toContain("Portfolios start at {ATRIUM_TIERS.Core.annualPriceDisplay}/year");
    expect(atriumFinalCTA).toContain("(up to {ATRIUM_TIERS.Core.maxUnits} units)");
    expect(atriumFinalCTA).toContain("30-day money-back guarantee on annual plans");
    // AUDIT REMEDIATION P0.5 (2026-12-18), restated 2026-12-22: monthly
    // billing EXISTS for every Atrium tier (annual ÷ 10) and ANNUAL is the
    // primary model — the FAQ must say exactly that, with matrix-derived
    // figures (no literals that can drift).
    expect(atriumFAQ).toContain("Annual upfront billing is the primary model");
    expect(atriumFAQ).toContain("Monthly billing is available as a deliberate alternative");
    expect(atriumFAQ).toContain("ATRIUM_TIERS");
    expect(atriumFAQ).not.toContain("billed annually");
    expect(atriumFAQ).not.toContain("not a monthly billing option");
  });

  it("2026-11-23: the diaspora owner callout is its own band before the FAQ", () => {
    const atriumDiaspora = read("src", "sites", "atrium", "sections", "AtriumDiaspora.tsx");
    expect(atriumSite).toContain("import { AtriumDiaspora } from './sections/AtriumDiaspora'");
    expect(atriumDiaspora).toContain("Managing Nigerian property from abroad");
    expect(atriumDiaspora).toContain("without relying on an unverified local proxy");
    // Grounded in the shipped product — the FAQ answer it promotes.
    expect(atriumDiaspora).toContain("Residents&rsquo; Portal");
    expect(atriumDiaspora).toContain("granular access controls");
  });

  it("2026-11-23 contact copy: response times, data-sharing and the sales address", () => {
    const drawer = read("src", "sites", "shared", "ContactSalesDrawer.tsx");
    // "within one business day" everywhere a reply is promised — no
    // unguaranteed 24-hour (or 24/7) claims.
    expect(drawer).not.toContain("within 24 hours");
    expect(drawer).toContain("we'll reply within one business day");
    expect(drawer).toContain("we will reply within one business day");
    expect(drawer).toContain("reach out to you within one business day");
    expect(hubFinalCTA).toContain("We reply within one business day.");
    const aloaFab = read("src", "sites", "shared", "AloaAssistantFab.tsx");
    expect(aloaFab).toContain("replies within one business day");
    // The data-sharing promise matches the Privacy Policy (§5.2–5.3):
    // never sold; essential providers bound by confidentiality — never
    // the absolute "never share with third parties".
    expect(drawer).not.toContain("We will never share your data with third parties");
    expect(drawer).toContain("We never sell your data or share it outside essential infrastructure and email delivery providers bound by confidentiality");
    // 2026-11-24 (owner direction): the practicepro.ng addresses were
    // fictitious — every contact surface carried the real inboxes.
    // 2026-12-22 (central email architecture): the fallback contact now
    // resolves from src/config/functionalContacts.ts (support role, env-
    // configurable) — no personal mailbox hardcoded in the surface.
    expect(drawer).toContain("supportAddress()");
    expect(drawer).not.toContain("practiceprosystems@gmail.com");
    expect(drawer).not.toContain("sales@fixture.example");
  });
});

describe("W4 — structured data: Organization + per-product apps", () => {
  it("declares the company as an Organization", () => {
    expect(index).toContain('"@type": "Organization"');
    expect(index).toContain("PracticePro Systems Limited");
    // R76 (2026-11-24): practicepro.ng never resolved (NXDOMAIN) — the
    // structured data now carries the LIVE deploy origin, so the id/url
    // graph is a graph of URLs that actually resolve.
    expect(index).toContain('"@id": "https://practice-pro-vega.vercel.app/#organization"');
  });

  it("one SoftwareApplication per product, published by the company", () => {
    // R47: the apps are named Vega and Atrium; the company is the
    // publisher. The product names carry no company prefix.
    expect(index).toContain('"name": "Vega"');
    expect(index).toContain('"name": "Atrium"');
    expect(index).not.toContain('"PracticePro Vega"');
    expect(index).not.toContain('"PracticePro Atrium"');
    // R76: live deploy origin (see the Organization test above).
    expect(index).toContain('"url": "https://practice-pro-vega.vercel.app/vega"');
    expect(index).toContain('"url": "https://practice-pro-vega.vercel.app/atrium"');
    expect(index).toContain(
      '"publisher": { "@id": "https://practice-pro-vega.vercel.app/#organization" }'
    );
  });

  it("R47 — the resources pages belong to the products; PracticePro is the builder", () => {
    // Owner: "in the resources page for Atrium, what I'm seeing is Practice
    // Pro. We need to be removing this Practice Pro from the Atrium product
    // unless it's where it's necessary... in the resources page, we should
    // have the brand Atrium. But where we're going to have the Practice Pro
    // is inside, at the bottom... I say built by Practice Pro." And: "the
    // resources should not be inside Practice Pro anymore... the Atrium one
    // should be in Atrium, the Vega one should be in Vega."
    // OWNER SPEC 2026-12-12 (Chunk 1): the ONE shared ResourcesPage — and
    // its "Law Firms / Property Managers" switcher — is retired for two
    // product-separated pages. The shared shell owns the chrome only;
    // each page carries ONLY its own product's corpus.
    const legal = read("src", "components", "resources", "LegalResourcesPage.tsx");
    const atrium = read("src", "components", "resources", "AtriumResourcesPage.tsx");
    const shell = read("src", "components", "resources", "ResourcesShell.tsx");
    expect(() => read("src", "components", "ResourcesPage.tsx")).toThrow();
    // The header carries the PRODUCT's mark and name — not the company's.
    expect(shell).toContain("<ProductMark product={product}");
    expect(shell).toContain("{productDisplay}");
    // The document identity (favicon + title) follows the product.
    // Mount-gated identity child (never clobbers the in-app shell
    // identity when the flag is absent).
    expect(shell).toContain("useProductBranding(product, true)");
    expect(shell).toContain("applyDocumentIdentity && <ProductIdentity");
    // NO product switching anywhere: the shared toggle is retired for
    // good — no handler, no copy. The chrome carries no audience-toggle
    // strings; each page carries only its OWN audience's vocabulary (the
    // legal page may say "Law Firms" in its own prose — the Atrium page
    // may not, and vice versa).
    expect(shell).not.toContain("onSwitchProduct");
    expect(shell).not.toContain("Law Firms");
    expect(shell).not.toContain("Property Managers");
    expect(legal).not.toContain("Property Managers");
    expect(atrium).not.toContain("Law Firms");
    // Strict content separation: the legal page carries the legal
    // corpus; the Atrium page carries the property corpus.
    expect(legal).toContain("NDPA 2023 Compliance Primer");
    expect(legal).toContain("Getting Started with Vega");
    expect(legal).not.toContain("Atrium OS");
    expect(atrium).toContain("Tenancy Ledger Governance");
    expect(atrium).toContain("Lease Renewal & Arrears Recovery Workflow");
    expect(atrium).not.toContain("ALOA AI Copilot");
    // Both routes stay product-scoped in the app wiring.
    expect(appIndex).toContain("'/vega/resources'");
    expect(appIndex).toContain("'/atrium/resources'");
    // PracticePro appears exactly where the owner puts it: the builder's
    // credit at the bottom — never as the product's name.
    expect(shell).toContain("is built by PracticePro Systems Ltd");
    for (const src of [legal, atrium, shell]) {
      expect(src).not.toContain("PracticePro Vega");
      expect(src).not.toContain("PracticePro Atrium");
      expect(src).not.toContain("PracticePro VEGA");
      expect(src).not.toContain("PracticePro ATRIUM");
    }
    // The company (hub) page no longer routes to a company resources page —
    // resources live with the products.
    expect(hubShell).not.toContain("onResources");
    expect(hubIndex).not.toContain("'/resources'");
    // The product shells keep their own Resources links.
    expect(vegaShell).toContain("Resources");
    expect(atriumShell).toContain("Resources");
    // The portal + receipt print documents speak the product's name, with
    // the builder's credit at the bottom.
    const tenantDocs = read("src", "components", "tenant", "TenantPortal", "DocumentsTab.tsx");
    expect(tenantDocs).not.toContain("PracticePro Atrium ·");
    expect(tenantDocs).toContain("Built by PracticePro Systems Ltd");
    const clientDash = read("src", "components", "client", "ClientDashboard.tsx");
    expect(clientDash).not.toContain("PracticePro VEGA ·");
  });

  it("R57/R60 — the Atrium mark is the Stepped Stack, the company logo's formula in yellow", () => {
    // Owner (R57): "the atrium favicon and logo, they are too chunky. i
    // think we ought to use a different color as well please. it should
    // look like the style of the practicepro logo but it should be a
    // different color that works well." Owner (R60): "make atrium
    // yellow instead of the current colour." So the mark IS the company
    // logo's construction (public/logo.svg): a FLAT YELLOW tile, three
    // stepped translucent white blocks (100/80/60%) and the letter cut
    // in negative space from the top block. The R57 indigo retires with
    // the emerald and the Coin before it.
    const marks = read("src", "components", "marketing", "brand", "ProductMarks.tsx");
    expect(marks).toContain("THE STEPPED STACK");
    expect(marks).not.toContain("Coin of the Courtyard");
    expect(marks).not.toContain("Coin of the House");
    // The tile is flat yellow, from the colour-agnostic tile token — no
    // gradient, no emerald, no indigo.
    expect(marks).toContain("rgb(var(--color-atrium-tile))");
    expect(marks).not.toMatch(/AtriumMark[\s\S]*?--color-atrium-jade/);
    expect(marks).not.toContain("--color-atrium-indigo");
    // The stepped white blocks at 100/80/60% — the company logo's own
    // three blocks.
    expect(marks).toMatch(/AtriumMark[\s\S]*?fill="#FFFFFF" fillOpacity="0\.8"/);
    expect(marks).toMatch(/AtriumMark[\s\S]*?fill="#FFFFFF" fillOpacity="0\.6"/);
    // The token is registered in index.css as the resolved yellow.
    const css = read("src", "index.css");
    expect(css).toContain("--color-atrium-tile: 234 179 8");
    // The standalone favicon SVG carries the same construction in
    // resolved hex.
    const atriumFavicon = read("public", "brand", "atrium", "favicon.svg");
    expect(atriumFavicon).toContain("THE STEPPED STACK");
    expect(atriumFavicon).toContain("#EAB308");
    expect(atriumFavicon).not.toContain("#10B981");
    expect(atriumFavicon).not.toContain("#4F46E5");
    expect(atriumFavicon).not.toContain("Coin of the Courtyard");
    // The AI assistants speak the product's name too.
    const guardrails = read("src", "constants", "identityGuardrails.ts");
    expect(guardrails).not.toContain("within PracticePro Atrium");
    expect(guardrails).not.toContain("within PracticePro Vega");
    const aloaPrompt = read("ai", "prompts", "03a-aloa-identity-guardrail.md");
    const ariaPrompt = read("ai", "prompts", "03b-aria-identity-guardrail.md");
    expect(aloaPrompt).not.toContain("powering PracticePro Vega");
    expect(ariaPrompt).not.toContain("powering PracticePro Atrium");
    expect(aloaPrompt).toContain("by PracticePro");
    expect(ariaPrompt).toContain("by PracticePro");
  });

  it("R51/R57 — the A is a BOX letter: flat top, vertical stems, no slants", () => {
    // Owner, R51: "make the 'A' have a flat top it looks too pointed
    // please. it should be a box 'A' not with slants." The R47 A had a
    // narrow apex and splayed legs (L-commands climbing to y 4.5). The
    // letterform is orthogonal end to end: flat top across the full
    // letter width, two vertical stems, a rectangular counter and a
    // squared foot notch — every drawing command is H or V. R57 keeps
    // the register but re-fits the letter inside the top block at the
    // company P's own stroke ratio (stems 4.5 of an 18-wide letter,
    // 25% — the P's exact proportion) and cuts it in negative space.
    const marks = read("src", "components", "marketing", "brand", "ProductMarks.tsx");
    const boxPath = "M15 7.5 H33 V25.5 H28.5 V19.5 H19.5 V25.5 H15 Z";
    const counterPath = "M19.5 10.5 H28.5 V16.5 H19.5 Z";
    expect(marks).toContain(boxPath);
    expect(marks).toContain(counterPath);
    // The pointed/slanted R47 silhouette is gone.
    expect(marks).not.toContain("M6 43.5 L21.5 4.5");
    expect(marks).not.toContain("L31.1 37.5");
    // The chunky R51 full-tile letter is retired too.
    expect(marks).not.toContain("M6 4.5 H42 V43.5");
    // The standalone favicon SVG carries the identical geometry.
    const atriumFavicon = read("public", "brand", "atrium", "favicon.svg");
    expect(atriumFavicon).toContain(boxPath);
    expect(atriumFavicon).toContain(counterPath);
    expect(atriumFavicon).not.toContain("M6 43.5 L21.5 4.5");
  });

  it("R60 — the Vega mark wears the light-enterprise navy + white star", () => {
    // Owner (R60): "please make the vega favicon/icon match the new
    // brand colours" — the R56 light rebrand's executive navy +
    // vibrant indigo register. The mark keeps the Seal construction but
    // the tile is NAVY (#1E3A8A → the deep-navy corner) and the star is
    // WHITE lit toward indigo (#C7D2FE) — the page's own
    // navy-buttons-with-white-text pairing. The R54 burnt-orange and
    // R37 claret registers both retire.
    const marks = read("src", "components", "marketing", "brand", "ProductMarks.tsx");
    expect(marks).toContain("rgb(var(--color-vega-seal))");
    expect(marks).toContain("rgb(var(--color-vega-seal-bright))");
    expect(marks).toContain("rgb(var(--color-vega-seal-ground))");
    // The claret/navy accent tokens never paint the mark's star.
    expect(marks).not.toMatch(/VegaMark[\s\S]*?--color-vega-gilt\)/);
    // The tokens carry the new brand's exact resolved hex.
    const css = read("src", "index.css");
    expect(css).toContain("--color-vega-seal: 255 255 255;");         /* #FFFFFF */
    expect(css).toContain("--color-vega-seal-bright: 199 210 254;");  /* #C7D2FE */
    expect(css).toContain("--color-vega-seal-ground: 30 58 138;");    /* #1E3A8A */
    // The whole vega page register follows the new brand.
    expect(css).toContain("--color-vega-gilt: 30 58 138;");           /* #1E3A8A */
    expect(css).toContain("--color-vega-parchment: 255 255 255;");    /* #FFFFFF */
    expect(css).not.toContain("224 122 63");
    const vegaFavicon = read("public", "brand", "vega", "favicon.svg");
    expect(vegaFavicon).toContain("#1E3A8A");
    expect(vegaFavicon).toContain("#C7D2FE");
    expect(vegaFavicon).not.toContain("#E07A3F");
    expect(vegaFavicon).not.toContain("#2E2015");
  });

  it("no fabricated aggregateRating anywhere", () => {
    expect(index).not.toContain("aggregateRating");
    expect(index).not.toContain("ratingValue");
  });

  it("page metadata leads with the company's scaling positioning (W16)", () => {
    expect(index).toContain(
      "<title>PracticePro Systems — Build Systems That Help Scale Your Business</title>"
    );
    expect(index).toContain(
      '<meta property="og:site_name" content="PracticePro Systems" />'
    );
  });
});

describe("2026-11-22 claims audit — every public claim states what the system does today", () => {
  const tiersSource = read("src", "constants", "tiers.ts");
  const aloaFab = read("src", "sites", "shared", "AloaAssistantFab.tsx");

  it("the reminder channel is WhatsApp, not email/in-app (what proactive.ts actually delivers)", () => {
    // convex/proactive.ts sendCourtReminders inserts scheduled_messages
    // with channel "whatsapp", dispatched to assigned lawyers via the
    // WhatsApp provider — the old "by email and in-app" copy overstated
    // the channel. Also tier-gated honestly (paid plans, Growth+).
    expect(vegaCredentials).toContain("delivered to assigned counsel on WhatsApp (paid plans)");
    expect(vegaAIDrafting).toContain("7 · 3 · 1 cadence to assigned counsel, by WhatsApp");
    expect(vegaSuite).toContain("automated WhatsApp reminders 7 · 3 · 1 days before each hearing");
    expect(vegaFAQ).toContain("delivered on WhatsApp");
    expect(vegaCredentials).not.toContain("by email and in-app");
    expect(vegaFAQ).not.toContain("by email and in-app");
    expect(aloaFab).not.toContain("by email and in-app");
    // The tier feature strings (rendered by the pricing matrix and the
    // in-app subscription page) carry the same channel truth.
    expect(tiersSource).not.toContain("(email & in-app)");
    expect(tiersSource).toContain("Court Date Reminders — automated alerts 7/3/1 days before hearings (WhatsApp)");
  });

  it("no 'shipping' vocabulary on the page — grounded practice language instead", () => {
    expect(vegaCredentials).not.toContain("shipping");
    expect(vegaSuite).not.toContain("shipping");
    expect(vegaAIDrafting).not.toContain("shipping");
    expect(vegaCredentials).toContain(
      "Every statement below describes a capability that is live"
    );
    expect(vegaSuite).toContain("live product, not a mockup");
  });

  it("the security posture is 'NDPA 2023-aligned', never an unearned 'Compliant' certification", () => {
    expect(vegaCredentials).toContain("NDPA 2023-aligned");
    expect(vegaCredentials).not.toContain("NDPA 2023 Compliant");
    expect(vegaFAQ).toContain("NDPA 2023-aligned");
    expect(vegaFAQ).not.toContain("NDPA 2023 compliant");
    // The no-training claim is the Terms' own written commitment.
    expect(vegaCredentials).toContain("never used to train or fine-tune any model");
  });

  it("the Regulatory Cross-Referencing engine is Enterprise-only — no phantom add-on", () => {
    // The add-on catalog (convex/addonCatalog.ts) carries seats, storage
    // and integration setup only — there is no compliance add-on to buy,
    // so the page must not sell one.
    expect(vegaAIDrafting).not.toContain("Available as an add-on");
    expect(vegaFAQ).not.toContain("Available as an add-on");
    expect(vegaFAQ).not.toContain("or as an add-on");
    expect(vegaAIDrafting).toContain("Included with the Enterprise plan.");
    expect(vegaFAQ).toContain("Included with the Enterprise plan.");
  });

  it("the Court Rules claim states the honesty caveats the engine itself carries", () => {
    // proceduralRules.ts flags state-specific periods for confirmation;
    // the landing copy now says the same out loud.
    expect(vegaAIDrafting).toContain("confirm your division");
    expect(vegaCredentials).toContain("all 36 states and the FCT");
    expect(vegaAIDrafting).toContain("all 36 states and the FCT");
  });

  it("the FAQ answers the practical questions firms actually ask (2026-11-22 expansion)", () => {
    const faqBlock = vegaFAQ.slice(vegaFAQ.indexOf("const FAQS"), vegaFAQ.indexOf("const CARD_BASE"));
    const questions = faqBlock.match(/q: '/g) || [];
    expect(questions.length).toBe(9);
    for (const pinned of [
      "How much does Vega cost?",
      "What does the free plan include?",
      "How long does it take to get started?",
      "How do court date reminders reach me?",
      "Does Vega handle litigation and transactional work alike?",
      "Can I bring my existing matters and documents?",
      "Is my data secure?",
      "What happens to my data if I leave?",
      "How do support and updates work?",
    ]) {
      expect(faqBlock).toContain(pinned);
    }
    // Grounded specifics, not filler: the free plan's real limits, the
    // 60-day export window (Privacy Policy §7), and the ingestion wizard.
    expect(faqBlock).toContain("up to 10 active matters");
    expect(faqBlock).toContain("export it within 60 days");
    expect(faqBlock).toContain("matter ingestion wizard");
  });

  it("the Vega footer ends cleanly — header-matched lockup, no Open Atrium, one © line", () => {
    // 2026-11-22 owner spec: mark + "Vega" horizontal like the header,
    // "by Practice Pro" below aligned to the mark; the Open Atrium
    // button and the redundant attribution/NDPA lines are gone; the page
    // ends with the © line and no divider rules around it.
    expect(vegaShell).toContain("by PracticePro");
    expect(vegaShell).not.toContain("Open Atrium");
    expect(vegaShell).not.toContain("Vega &amp; Atrium · Built by PracticePro");
    expect(vegaShell).not.toContain("NDPA 2023 Compliant · TLS 1.3");
    expect(vegaShell).toContain("PracticePro Systems Limited, Lagos, Nigeria");
    expect(vegaShell).not.toContain("border-t border-slate-200 pt-8");
  });
});

describe("AUDIT REMEDIATION Round 3 — P1-7 / P1-8 / P1-9 (2026-12-18)", () => {
  it("P1-8: the nav matches the page — the orphaned bands join nav + scroll-spy, the label tells the truth", () => {
    expect(vegaShell).toContain('data-nav-id="why-nigeria"');
    expect(vegaShell).toContain('data-nav-id="institutional-readiness"');
    expect(vegaShell).toContain(">\n                    Solutions\n                <");
    expect(vegaShell).not.toContain(">Practice Areas<");
    expect(vegaSite).toContain("'home', 'suite', 'vox', 'why-nigeria', 'practice-areas', 'institutional-readiness', 'pricing'");
  });

  it("P1-8: the suite honesty line covers the two chipped previews; no phantom tier claim; the hero claims the mechanism", () => {
    expect(vegaSuite).toContain("Preview chip are live walkthroughs");
    expect(vegaHotspots).not.toContain("ride the Enterprise plan");
    expect(vegaHero).toContain("fired on schedule");
    expect(vegaHero).not.toContain("fired on time");
  });

  it("P1-9: one mailbox, one alias, one wordmark — and footer legal links are real anchors", () => {
    // 2026-12-22 (central email architecture): the FAQ's account-matters
    // contact resolves from the registry (support role) — the personal
    // mailbox is gone from the surface.
    expect(vegaFAQ).toContain("account matters (${supportAddress()})");
    expect(vegaFAQ).not.toContain("practiceprosystems@gmail.com");
    expect(vegaSiteConfig).not.toContain("practiceprovega@gmail.com");
    for (const shell of [vegaShell, atriumShell, hubShell]) {
      // the published strings — owner-quote comments keep their verbatim text
      expect(shell).not.toContain("Practice Pro Systems");
      expect(shell).not.toContain("by Practice Pro");
      expect(shell).toContain('href="/privacy-policy"');
      expect(shell).not.toContain("<span onClick={onPrivacyClick}");
    }
    expect(atriumShell).toContain('href="/terms-of-service"');
    expect(hubShell).toContain('href="/cookie-policy"');
  });

  it("P1-7: the estate band names the interactive preview; the desktop frame collapses below md; the handset fits its container", () => {
    expect(atriumEstate).toContain("an interactive preview: the app itself");
    expect(atriumEstate).toContain("hidden md:block lg:col-span-7");
    expect(atriumEstate).toContain("lg:col-span-5");
    expect(atriumEstate).toContain("scale={phoneScale}");
    expect(estatePhone).toContain("scale?: number");
    expect(estatePhone).not.toContain("SCALE = 0.72");
    expect(atriumFeatures).toContain("available standalone");
  });

  it("9.3: the bare /apply route redirects to the hub home", () => {
    expect(appIndex).toContain("location.pathname === '/apply'");
    expect(appIndex).toContain('<Navigate to="/" replace />');
  });
});

describe("AUDIT REMEDIATION Round 4 — P1-10 / P2-12 / P2-14 (2026-12-18)", () => {
  it("P1-10: the shells ship exactly one canonical link, mirroring og:url; titles unified", () => {
    const shells: Array<[string, string]> = [
      [read("index.html"), "https://practice-pro-vega.vercel.app/"],
      [read("vega.html"), "https://practice-pro-vega.vercel.app/vega"],
      [read("atrium.html"), "https://practice-pro-vega.vercel.app/atrium"],
      [read("visitormanagement.html"), "https://practice-pro-vega.vercel.app/visitormanagement"],
    ];
    for (const [html, url] of shells) {
      const canonicals = html.match(/rel="canonical" href="[^"]*"/g) || [];
      expect(canonicals).toHaveLength(1);
      expect(canonicals[0]).toContain(url);
      // the shells sell the three-product story (SENTRY is public per D-S3)
      expect(html).not.toContain("Two products");
    }
    // the route table carries the same titles the shells + branding swap to
    expect(seoSource).toContain("Vega — Legal Practice OS for Nigerian Law Firms | PracticePro");
    expect(seoSource).toContain("Atrium — Property Management OS for Nigerian Portfolios | PracticePro");
  });

  it("P2-12: the six overlays share the focus trap; skip links carry static z classes", () => {
    // The PUBLIC overlays use the overlay trap (scroll-lock + always-focus);
    // the in-app Modal/Drawer shells keep the V7 useFocusTrap untouched.
    const trap = read("src/hooks/useOverlayFocusTrap.ts");
    expect(trap).toContain("export function useOverlayFocusTrap");
    for (const f of [
      read("src/sites/vega/VegaShell.tsx"),
      read("src/sites/atrium/AtriumShell.tsx"),
      read("src/sites/hub/HubShell.tsx"),
      read("src/sites/shared/ContactSalesDrawer.tsx"),
      read("src/sites/shared/LegalDirectoriesDrawer.tsx"),
      read("src/sites/hub/sections/OurWorkSection.tsx"),
    ]) {
      expect(f).toContain("useOverlayFocusTrap(");
    }
    // the old hand-rolled lock in the hub preview modal is gone (one lock owner)
    expect(read("src/sites/hub/sections/OurWorkSection.tsx")).not.toContain("prevOverflow");
    for (const f of [
      read("src/sites/vega/index.tsx"),
      read("src/sites/hub/index.tsx"),
      read("src/sites/atrium/index.tsx"),
      read("src/sites/sentry/index.tsx"),
    ]) {
      // the focus variant is interpolated from the ladder's own literal —
      // a COMPLETE token in overlays/constants.ts (it already carries the
      // `focus:` prefix). Composing another `focus:` in front of it produced
      // the dead class `focus:focus:z-[300]`, which Tailwind never extracts
      // — the skip link never actually raised its z rung. D14 repair: the
      // interpolation is now the whole class token, exactly as extracted.
      expect(f).toContain("${SITE_OVERLAY_FOCUS}");
      expect(f).not.toContain("focus:${SITE_OVERLAY_FOCUS}");
      expect(f).not.toContain("focus:${Z_CLASS.siteOverlay} ");
    }
    // FAQ trigger/panel pairs are announced
    expect(vegaFAQ).toContain("aria-controls={`vega-faq-panel-${i}`}");
    expect(read("src/sites/atrium/sections/AtriumFAQ.tsx")).toContain("aria-controls={`atrium-faq-panel-${i}`}");
  });

  it("P2-14: the cookie banner offers an explicit reject path (D-S6)", () => {
    const banner = read("src/components/CookieConsent.tsx");
    expect(banner).toContain("onClick={handleReject}");
    expect(banner).toContain("onClick={handleAccept}");
    // declining stores 'false' and must NOT initialise analytics
    const rejectIdx = banner.indexOf("const handleReject");
    const rejectBody = banner.slice(rejectIdx, banner.indexOf("};", rejectIdx));
    expect(rejectBody).not.toContain("initPostHog");
    expect(rejectBody).toContain("'practicepro_cookie_consent', 'false'");
  });
});
