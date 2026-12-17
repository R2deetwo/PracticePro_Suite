# scripts/archive — one-shot round scripts

The per-round QA/evidence harnesses of completed rounds (r21…r71, round54,
qa-vega/qa-tiers/qa-suite and friends), moved here 2026-12-17 by the
repo-hygiene round. These were tied to specific shipping rounds: they
hardcode the LAN IPs, download paths, production SHAs and Playwright
fixtures of the day they ran, and nothing in CI, package.json or the test
suite references them (grep-verified at move time).

They stay in-tree (not deleted) because the worklog cites them as evidence
for their rounds. Do NOT add new scripts here — a script that outlives its
round should graduate into a named tool under scripts/ with its own
argument handling, and a round-scoped one-off belongs in the round's
worklog, not the tree.

Live scripts that must NOT be archived: every `check-*.mjs` gate (CI
dependencies), the `generate-*` asset generators, `sync-*`, `seed.ts`,
`audit-identity.py`, `run-audit.sh`, `generate-version-manifest.cjs`,
`generate-sitemap.mjs`, `bust-css-cache.cjs`, `mark-healthy.cjs`.
