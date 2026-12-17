#!/usr/bin/env node
/**
 * generate-pwa-icons.cjs — renders the PWA install icons from the brand
 * marks so the app is genuinely installable (manifest icons are a hard
 * installability criterion in Chromium).
 *
 *   public/icons/icon-{192,512}.png               (PracticePro company mark)
 *   public/icons/icon-maskable-{192,512}.png      (full-bleed green + mark @72%)
 *   public/brand/{vega,atrium,komplete}/icon-{192,512}.png
 *   public/brand/{vega,atrium,komplete}/icon-maskable-{192,512}.png
 *
 * "any" icons render each mark SVG as-is. "maskable" icons put the same
 * mark at 72% on a full-bleed square of the mark's own ground colour —
 * Android's adaptive launcher crops the canvas to a circle/squircle and
 * only the centre 80% ("safe zone") is guaranteed visible, so the mark
 * shrinks and the ground bleeds to the edges. Because the bleed colour
 * IS the mark's tile colour, the rounded corners vanish seamlessly.
 *
 * Run:  node scripts/generate-pwa-icons.cjs   (from the repo root)
 * Assets are COMMITTED — this script only re-runs when a mark changes
 * (same contract as generate-brand-assets.cjs).
 */
const sharp = require('sharp');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');

/** Wrap an SVG mark at `scale` on a full-bleed `bg` square (maskable). */
const maskableWrap = (svg, bg, scale = 0.72) => {
  const VB = 48; // every brand mark is a 48x48-viewBox tile
  const size = VB * scale;
  const off = (VB - size) / 2;
  // Strip the XML prolog/comments noise — embed the mark's <svg> body is
  // fragile, so instead nest the WHOLE svg inside an <svg> with x/y/w/h.
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${VB} ${VB}">
  <rect width="${VB}" height="${VB}" fill="${bg}"/>
  <svg x="${off}" y="${off}" width="${size}" height="${size}" viewBox="0 0 ${VB} ${VB}">${svg}</svg>
</svg>`;
};

const SPECS = [
  {
    dir: path.join(PUBLIC, 'brand', 'vega'),
    svg: 'favicon.svg',
    bg: '#1E3A8A', // the Seal's navy tile
  },
  {
    dir: path.join(PUBLIC, 'brand', 'atrium'),
    svg: 'favicon.svg',
    bg: '#EAB308', // the Stepped Stack's yellow tile
  },
  {
    dir: path.join(PUBLIC, 'brand', 'komplete'),
    svg: 'favicon.svg',
    bg: '#101A30', // the Twin Coins' deep-ink ground
  },
];

async function renderSet(dir, svgFile, bg) {
  const svgPath = path.join(dir, svgFile);
  const svg = fs.readFileSync(svgPath, 'utf8');
  for (const size of [192, 512]) {
    await sharp(Buffer.from(svg), { density: 400 })
      .resize(size, size)
      .png()
      .toFile(path.join(dir, `icon-${size}.png`));
    const mask = maskableWrap(svg, bg);
    await sharp(Buffer.from(mask), { density: 400 })
      .resize(size, size)
      .png()
      .toFile(path.join(dir, `icon-maskable-${size}.png`));
  }
  console.log(`  icons: ${path.relative(ROOT, dir)}/icon-{192,512}.png + maskable`);
}

(async () => {
  console.log('Rendering PWA install icons…');
  for (const spec of SPECS) {
    await renderSet(spec.dir, spec.svg, spec.bg);
  }

  // Default PracticePro set: the company logo (public/logo.svg is a
  // 256-viewBox full-bleed green square with the stepped-P construction).
  const iconsDir = path.join(PUBLIC, 'icons');
  fs.mkdirSync(iconsDir, { recursive: true });
  const logo = fs.readFileSync(path.join(PUBLIC, 'logo.svg'), 'utf8');
  for (const size of [192, 512]) {
    await sharp(Buffer.from(logo), { density: 400 })
      .resize(size, size)
      .png()
      .toFile(path.join(iconsDir, `icon-${size}.png`));
    const mask = maskableWrap(logo, '#16A34A');
    await sharp(Buffer.from(mask), { density: 400 })
      .resize(size, size)
      .png()
      .toFile(path.join(iconsDir, `icon-maskable-${size}.png`));
  }
  console.log(`  icons: public/icons/icon-{192,512}.png + maskable (PracticePro)`);
  console.log('Done.');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
