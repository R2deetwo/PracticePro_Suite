#!/usr/bin/env node
/**
 * scripts/check-docs-consistency.mjs — Lightweight P3 documentation
 * consistency & secret-hygiene gate.
 *
 * Verifies that operational documentation (README.md, ARCHITECTURE.md,
 * RUNBOOK.md, docs/ops/ENVIRONMENTS.md):
 *   1. Exists and names the authoritative production frontend and backend
 *      (practice-pro-suite.vercel.app + curious-warthog-757).
 *   2. Does not contain leaked secret/token patterns.
 *   3. Matches vercel.json's joint Convex+Vite build command contract.
 */

import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const requiredDocs = [
  'README.md',
  'ARCHITECTURE.md',
  'RUNBOOK.md',
  'docs/ops/ENVIRONMENTS.md',
];

const errors = [];

// 1. Verify vercel.json joint deploy contract
const vercelPath = path.join(root, 'vercel.json');
if (!fs.existsSync(vercelPath)) {
  errors.push('Missing vercel.json');
} else {
  const vercel = JSON.parse(fs.readFileSync(vercelPath, 'utf8'));
  if (!String(vercel.buildCommand || '').includes('npx convex deploy')) {
    errors.push('vercel.json buildCommand must include "npx convex deploy"');
  }
}

// 2. Secret hygiene & authoritative target checks across core docs
const secretPatterns = [
  /\bghp_[A-Za-z0-9]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bsk_live_[A-Za-z0-9]{16,}\b/,
  /\b(?:prod|dev):[a-z0-9-]+\|[A-Za-z0-9+/=_-]{16,}\b/,
];

for (const rel of requiredDocs) {
  const full = path.join(root, rel);
  if (!fs.existsSync(full)) {
    errors.push(`Missing required documentation file: ${rel}`);
    continue;
  }
  const text = fs.readFileSync(full, 'utf8');
  if (!text.includes('practice-pro-suite.vercel.app')) {
    errors.push(`${rel} must reference authoritative production URL practice-pro-suite.vercel.app`);
  }
  if (!text.includes('curious-warthog-757')) {
    errors.push(`${rel} must reference authoritative Convex deployment curious-warthog-757`);
  }
  for (const re of secretPatterns) {
    if (re.test(text)) {
      errors.push(`${rel} matched forbidden secret/token pattern: ${re}`);
    }
  }
}

if (errors.length > 0) {
  console.error('check-docs-consistency FAILED:');
  for (const err of errors) console.error(`  - ${err}`);
  process.exit(1);
}

console.log(`✓ check-docs-consistency: ${requiredDocs.length} operational docs verified against vercel.json and production targets.`);
