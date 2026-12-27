#!/usr/bin/env node
/**
 * generate-product-pages.cjs — derives the per-product HTML shells from
 * index.html (R76, 2026-11-24 WhatsApp share audit).
 *
 * WHY: the app is a single Vite SPA — one index.html for every route — so
 * WhatsApp's crawler (which does NOT run JavaScript) saw the HUB's og:
 * card no matter which URL was shared. Sharing practice-pro-vega.vercel.app
 * /vega in a lawyer group rendered the company card, never the Vega card.
 * The fix is Vite multi-page: vega.html and atrium.html as separate entry
 * HTML shells, each with its own static OG/Twitter card, JSON-LD, favicons
 * and theme colour. Vercel rewrites map /vega → /vega.html and /atrium →
 * /atrium.html (ahead of the SPA catch-all), so:
 *   - crawlers get route-correct og: tags (crisp WhatsApp link previews),
 *   - browsers get the exact same SPA (the shell difference is head-only,
 *     the boot scripts are pathname-agnostic and already treat /vega and
 *     /atrium as public routes).
 *
 * The product pages are GENERATED from index.html (single source of truth
 * — a head change in index.html propagates by re-running this script):
 *   node scripts/generate-product-pages.cjs
 *
 * What changes per product shell (everything else is byte-identical):
 *   title / meta description / keywords
 *   og:title, og:description, og:image (absolute), og:image:alt, og:url
 *   twitter:title/description/image/image:alt
 *   favicons + apple-touch-icon (the product marks from public/brand/)
 *   theme-color (light scheme) + apple-mobile-web-app-title
 *   JSON-LD: Organization + ONLY that product's SoftwareApplication node
 *   (the FAQPage block is hub-level content and stays on the hub only)
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const INDEX = path.join(ROOT, 'index.html');
const ORIGIN = 'https://practice-pro-suite.vercel.app';

const PRODUCTS = {
  vega: {
    file: 'vega.html',
    // 2026-11-25 (initial-load fix): product pre-paint + boot-overlay tint.
    // prePaint = the ground this shell paints from the FIRST HTML paint
    // until the app's own CSS takes over (Vega's pristine white paper —
    // .theme-vega --color-paper: #FFFFFF). bootOverlay = the session-boot
    // overlay's ground on this product's page (Vega night blue #172554 —
    // --color-vega-night, the deep navy of Vega's dark bands). Together
    // they keep the pre-app phase product-scoped: no bare white flash, no
    // generic hub register on a product route.
    prePaint: '#FFFFFF',
    bootOverlay: '#172554',
    title: 'Vega — Legal Practice OS for Nigerian Law Firms | PracticePro',
    description:
      'Case management, AI-assisted drafting with ALOA, court-rule-aware calendaring and billing for Nigerian law firms — from intake to judgment, in one workspace. A PracticePro product.',
    keywords:
      'PracticePro Vega, legal practice management Nigeria, law firm software Lagos, case management Nigeria, legal drafting software, court rule calendaring, ALOA AI, law firm billing, Nigerian law firms',
    ogImageAlt: 'PracticePro Vega — the legal practice OS for Nigerian law firms',
    twitterDescription:
      'Vega — the legal practice OS for Nigerian law firms: matters, AI-assisted drafting with ALOA, court-rule-aware calendaring and billing in one workspace.',
    url: `${ORIGIN}/vega`,
    ogImage: `${ORIGIN}/assets/landing/og-vega.png`,
    themeLight: '#FFFFFF',
    appleTitle: 'Vega',
    faviconComment: 'Vega product mark (the Seal)',
    faviconSvg: '/brand/vega/favicon.svg',
    faviconPng: '/brand/vega/favicon-48.png',
    appleTouch: '/brand/vega/apple-touch-icon.png',
  },
  atrium: {
    file: 'atrium.html',
    // 2026-11-25 (initial-load fix): Atrium cream paper (.theme-atrium
    // --color-paper: #FAF7F2) pre-paint + the Well-Kept Estate's emerald
    // (#059669) on the session-boot overlay.
    prePaint: '#FAF7F2',
    bootOverlay: '#059669',
    title: 'Atrium — Property Management OS for Nigerian Portfolios | PracticePro',
    description:
      "Rent and service-charge collection, residents' portal, maintenance workflows, Sentry Pass visitor management and revenue intelligence for Nigerian property portfolios — applying the tenancy law of all 36 states and the FCT. A PracticePro product.",
    keywords:
      'PracticePro Atrium, property management software Nigeria, rent collection Lagos, service charge management, estate management software, tenant portal Nigeria, property portfolio software, ARIA AI, Nigerian tenancy law',
    ogImageAlt: 'PracticePro Atrium — the property management OS for Nigerian portfolios',
    twitterDescription:
      'Atrium — the property management OS for Nigerian portfolios: rent and service-charge collection, residents portal, maintenance and revenue intelligence in one place.',
    url: `${ORIGIN}/atrium`,
    ogImage: `${ORIGIN}/assets/landing/og-atrium.png`,
    themeLight: '#059669',
    appleTitle: 'Atrium',
    faviconComment: 'Atrium product mark (the Stepped Stack)',
    faviconSvg: '/brand/atrium/favicon.svg',
    faviconPng: '/brand/atrium/favicon-48.png',
    appleTouch: '/brand/atrium/apple-touch-icon.png',
  },
  // AUDIT REMEDIATION (2026-12-18): SENTRY becomes the third public
  // product (owner decisions D-S1/D-S3) with its own crawler shell.
  // The /sentry route stays the LIVE gatehouse portal untouched; the
  // marketing surface lives at /visitormanagement.
  // SENTRY STANDALONE PHASE 1 (brand record/assets): the Gatehouse mark,
  // favicon and OG card now EXIST (scripts/generate-sentry-brand-assets.py
  // → public/brand/sentry/ + og-sentry.png), so the shell carries the
  // product's own favicon block and social card instead of the company
  // defaults. The copy is UNCHANGED — the QR-pass claim defect and the
  // stale copy fixes stay Phase 4 (S-DEC guardrail), not silently edited
  // inside a brand round.
  sentry: {
    file: 'visitormanagement.html',
    // Sentry's register is the dark gatehouse (the portal chrome's
    // slate-950) — pre-paint dark, boot overlay dark, so the pre-app
    // phase never flashes white on a dark page.
    prePaint: '#0B1220',
    bootOverlay: '#0B1220',
    title: 'Sentry — Visitor Management & Access Control | PracticePro',
    description:
      'Visitor pre-authorisation, 6-digit access codes and QR passes, gatehouse verification, entry and exit records, and offline-first verification for estates and organisations — standalone, with an optional Atrium integration. A PracticePro product.',
    keywords:
      'PracticePro Sentry, visitor management Nigeria, access control estate, gatehouse verification, visitor pass Nigeria, guest access codes, estate security software, SentryPass, PracticePro Sentry',
    ogImageAlt: 'PracticePro Sentry — visitor management and access control',
    twitterDescription:
      'Sentry — visitor management and access control: pre-authorisation, access codes, gatehouse verification and audit history. Standalone, with an optional Atrium integration.',
    url: `${ORIGIN}/visitormanagement`,
    ogImage: `${ORIGIN}/assets/landing/og-sentry.png`,
    themeLight: '#0B1220',
    appleTitle: 'Sentry',
    faviconComment: 'Sentry product mark (the Gatehouse)',
    faviconSvg: '/brand/sentry/favicon.svg',
    faviconPng: '/brand/sentry/favicon-48.png',
    appleTouch: '/brand/sentry/apple-touch-icon.png',
  },
};

const src = fs.readFileSync(INDEX, 'utf8');

/** Replace a whole tag. Paired elements (title) match their FULL element
 *  (opening + inner text + closing); void elements (meta) match just the
 *  self-contained opening tag.
 *
 *  2026-11-25 (unstyled-flash fix): the previous pattern matched ONLY the
 *  opening tag of the prefix. For the paired <title> that left the ORIGINAL
 *  title text + a bare "</title>" behind in the output as stray <head>
 *  text — and the HTML parser kicks stray head text into the <body>, so
 *  /vega and /atrium rendered "PracticePro Systems — Build Systems That
 *  Help Scale Your Business" as unstyled text above #root (the reported
 *  top-left flash on initial load). Paired tags now consume their whole
 *  element; void tags are unchanged (they carry no inner text).
 */
function replaceTag(html, prefix, newTag, paired = false) {
  const re = paired
    ? new RegExp(`[ \\t]*<(${prefix})[^>]*>[\\s\\S]*?</${prefix}>\\n?`, 'g')
    : new RegExp(`[ \\t]*<(${prefix})[^>]*>\\n?`, 'g');
  // AUDIT REMEDIATION (2026-12-18): the no-match guard compared OUTPUT to
  // INPUT — but a replacement can legitimately be IDENTICAL to the text it
  // replaces (Sentry's og:image is the brand image the hub shell already
  // carries), which read as "no match" and aborted the run. Detect the
  // match on the REGEX, not on the diff.
  if (!re.test(html)) throw new Error(`replaceTag found no match for: ${prefix}`);
  re.lastIndex = 0; // .test advanced a global regex
  return html.replace(re, () => `${newTag}\n`);
}

for (const [key, p] of Object.entries(PRODUCTS)) {
  let html = src;

  // 1) Title (PAIRED element — the full <title>…</title> element is
  //    replaced; see replaceTag's unstyled-flash fix above).
  html = replaceTag(html, 'title', `  <title>${p.title}</title>`, true);

  // 2) Description / keywords.
  html = replaceTag(html, 'meta name="description"', `  <meta name="description" content="${p.description}" />`);
  html = replaceTag(html, 'meta name="keywords"', `  <meta name="keywords" content="${p.keywords}" />`);

  // 3) OG block (title/description/image/alt; site_name and the R76
  //    absolute-URL comment stay from the hub shell).
  html = replaceTag(html, 'meta property="og:title"', `  <meta property="og:title" content="${p.title}" />`);
  html = replaceTag(html, 'meta property="og:description"', `  <meta property="og:description" content="${p.description}" />`);
  html = replaceTag(html, 'meta property="og:url"', `  <meta property="og:url" content="${p.url}" />`);
  // 3b) AUDIT REMEDIATION P1-10 (2026-12-18): each product shell ships a
  //     canonical link mirroring og:url (see the index.html comment for the
  //     D-S4 domain stance — deploy origin until practicepro.ng resolves).
  html = html.replace(
    /  <link rel="canonical" href="[^"]*" \/>/,
    `  <link rel="canonical" href="${p.url}" />`,
  );
  html = replaceTag(html, 'meta property="og:image"', `  <meta property="og:image" content="${p.ogImage}" />`);
  html = replaceTag(html, 'meta property="og:image:alt"', `  <meta property="og:image:alt" content="${p.ogImageAlt}" />`);

  // 4) Twitter block.
  html = replaceTag(html, 'meta name="twitter:title"', `  <meta name="twitter:title" content="${p.title}" />`);
  html = replaceTag(html, 'meta name="twitter:description"', `  <meta name="twitter:description" content="${p.twitterDescription}" />`);
  html = replaceTag(html, 'meta name="twitter:image"', `  <meta name="twitter:image" content="${p.ogImage}" />`);
  html = replaceTag(html, 'meta name="twitter:image:alt"', `  <meta name="twitter:image:alt" content="${p.ogImageAlt}" />`);

  // 5) Favicons — the company P data-URL tile becomes the product marks.
  //    (SKIPPED for a product without its own brand assets — e.g. Sentry,
  //    whose shell keeps the company favicon block until a Sentry mark
  //    ships. Nothing is fabricated.)
  if (p.faviconSvg) {
  const faviconBlock = `  <!-- ${p.faviconComment} -->
  <link rel="icon" href="${p.faviconSvg}" type="image/svg+xml" />
  <link rel="icon" href="${p.faviconPng}" type="image/png" />
  <link rel="apple-touch-icon" href="${p.appleTouch}" />`;
  html = html.replace(
    /[ \t]*<!-- PracticePro Top Block Favicon -->\n[ \t]*<link rel="icon"\n[\s\S]*?type="image\/svg\+xml" \/>\n/,
    () => `${faviconBlock}\n`,
  );
  }

  // 6) theme-color (light) + apple-mobile-web-app-title.
  html = html.replace(
    /(<meta name="theme-color" content=")#16A34A(" media="\(prefers-color-scheme: light\)")/,
    `$1${p.themeLight}$2`,
  );
  html = replaceTag(
    html,
    'meta name="apple-mobile-web-app-title"',
    `  <meta name="apple-mobile-web-app-title" content="${p.appleTitle}">`,
  );

  // 7) JSON-LD: drop the OTHER products' SoftwareApplication nodes — the
  //    hub @graph carries every public product (Vega, Atrium, Sentry), and
  //    each product shell ships Organization + ONLY its own node.
  for (const otherKey of Object.keys(PRODUCTS)) {
    if (otherKey === key) continue;
    const otherName = otherKey.charAt(0).toUpperCase() + otherKey.slice(1);
    const dropRe = new RegExp(
      `      \\{\\n        "@type": "SoftwareApplication",\\n        "name": "${otherName}",[\\s\\S]*?      \\},?\\n`,
    );
    html = html.replace(dropRe, '');
  }

  // 7b) AUDIT REMEDIATION P0.1 (2026-12-18): when the dropped node was the
  //     LAST member of the @graph array (e.g. dropping Atrium for vega.html),
  //     the preceding node's trailing comma is left facing the closing
  //     bracket — invalid STRICT JSON, which strict parsers reject outright
  //     (the live /vega defect: the whole Organization + SoftwareApplication
  //     graph was at risk of being discarded). Normalize a trailing comma
  //     before the @graph's closing bracket. Anchored on "@graph": [ so the
  //     hub-level FAQPage block (second ld+json script) is never touched.
  html = html.replace(
    /(<script type="application\/ld\+json">[\s\S]*?"@graph": \[[\s\S]*?),(\s*\n\s*\][\s\S]*?<\/script>)/,
    '$1$2',
  );

  // 8) JSON-LD: drop the hub-level FAQPage block (structured data for THIS
  //    page is Organization + this product's SoftwareApplication).
  const faq = html.match(/[ \t]*<script type="application\/ld\+json">\s*\{\s*"@context": "https:\/\/schema\.org",\s*"@type": "FAQPage"[\s\S]*?<\/script>\n/);
  if (faq) html = html.replace(faq[0], '');

  // 9) Generated-shell marker (right after the doctype comment-free line).
  html = html.replace(
    '<!DOCTYPE html>\n<html lang="en">\n',
    `<!DOCTYPE html>\n<!-- GENERATED by scripts/generate-product-pages.cjs (R76) — do not edit by hand;\n     re-run the script after changing index.html. -->\n<html lang="en">\n`,
  );

  // 10) PRODUCT PRE-PAINT (2026-11-25 initial-load fix). Injected AFTER the
  //     shell's main <style> block so same-specificity rules win the
  //     cascade: html paints this product's ground from the very first
  //     paint (before any CSS bundle arrives), and the session-boot
  //     overlay carries the product's ground instead of the hub green —
  //     Vega night blue on /vega, Atrium green on /atrium. Head-only:
  //     the DOM the SPA hydrates stays byte-identical to the hub shell.
  const prePaint = `\n  <!-- PRODUCT PRE-PAINT (generated — see scripts/generate-product-pages.cjs):
       this route paints its OWN product ground from the first HTML paint
       until the app's styles take over (never a bare white/dark flash,
       never the generic hub register). The boot overlay — shown only to
       session-restoring visitors per the splash discipline — carries the
       same product ground. -->
  <style>
    html { background: ${p.prePaint}; }
    #pp-boot-overlay { background: ${p.bootOverlay}; }
  </style>
`;
  html = html.replace(/(\n  <\/style>\n)/, `$1${prePaint}`);

  fs.writeFileSync(path.join(ROOT, p.file), html);
  console.log(`  ✓ ${p.file} (${(html.length / 1024).toFixed(1)} KB)`);
}

// 11) AUDIT REMEDIATION P0.1 (2026-12-18): strict JSON-LD validation.
//     Every application/ld+json block in the hub shell AND every generated
//     product shell must parse with JSON.parse (strict). A structured-data
//     block a strict parser rejects is silently discarded by search engines
//     and link-preview crawlers — the failure mode behind the live /vega
//     trailing-comma defect. The generator now refuses to emit invalid shells.
console.log('Validating JSON-LD (strict JSON.parse):');
let ldValidated = 0;
for (const file of ['index.html', ...Object.values(PRODUCTS).map((p) => p.file)]) {
  const content = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const blocks = content.match(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g) || [];
  blocks.forEach((block, i) => {
    const body = block
      .replace(/^<script type="application\/ld\+json">/, '')
      .replace(/<\/script>$/, '');
    try {
      JSON.parse(body);
      ldValidated += 1;
    } catch (err) {
      throw new Error(`Invalid JSON-LD in ${file} (block ${i + 1}): ${err.message}`);
    }
  });
  console.log(`  ✓ ${file}: ${blocks.length} block(s) valid strict JSON`);
}
console.log(`Done — ${ldValidated} JSON-LD block(s) validated.`);
