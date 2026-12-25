#!/usr/bin/env node
/**
 * receipt-audit-fixture.mjs — offline dry-run of the R1–R5 classifier.
 *
 * This is NOT a production audit and never connects to Convex. It loads a
 * synthetic fixture shaped exactly like the inline query in
 * scripts/audit-receipts.mjs and prints the classification counts + record
 * IDs, so the shared classifier can be verified without a deploy key.
 *
 * The fixture contains no production records. The output is evidence of
 * classifier behaviour only — it must never be reported as a production
 * finding.
 *
 * Usage:
 *   node scripts/receipt-audit-fixture.mjs [path/to/fixture.json]
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { classifyReceiptData } = require('./lib/receipt-audit-classifier.cjs');

const fixturePath = process.argv[2] || 'tests/fixtures/receipt-audit/sample.json';
const data = JSON.parse(readFileSync(fixturePath, 'utf8'));
const result = classifyReceiptData(data);

const report = {
    mode: 'FIXTURE DRY-RUN — not a production audit; no Convex connection was made',
    fixture: fixturePath,
    generatedAt: new Date().toISOString(),
    counts: result.counts,
    findings: {
        R1_duplicatePairGroups: result.r1Groups,
        R2_retryDuplicatedDeliveries: result.duplicateDeliveries,
        R3_duplicateNotificationNumbers: result.r3Groups,
        R4_deliveredButNotPersisted: result.deliveredButNotPersisted,
        R5_stampedButNeverDelivered: result.stampedButNeverDelivered,
    },
};

console.log(JSON.stringify(report, null, 2));
