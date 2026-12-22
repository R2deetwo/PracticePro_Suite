# Scripts

Development, debugging, and migration utilities. These are NOT part of the application runtime.

Run individual scripts with: `node scripts/<filename>` or `npx tsx scripts/<filename>.ts`

Migration tooling is kept strictly separate from ordinary application workflows:

- `migrate-legacy-convex.ts` — the legacy Convex reconciliation, dry-run,
  readiness-report and APPROVED-import tool (fail-closed behind the §29
  approval manifest gate). Full documentation: `docs/ops/LEGACY_MIGRATION.md`.
  It never contacts a deployment unless an approval manifest passes every
  gate AND an explicit `--target-adapter convex` is supplied.
- `legacy-convex-export.mjs` — the export/recovery helper (read-only source
  operations; import execution deliberately NOT here, see the doc above).
