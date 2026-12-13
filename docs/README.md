# PracticePro Documentation Index

This folder holds the **active source of truth** documentation. Historical detail lives in [`worklog.md`](../worklog.md) and [`docs/worklog/`](worklog/) (the round-by-round engineering log); nothing is archived on disk — retired documents are deleted at the owner's direction (root-level cleanup, 2026-12-03).

## Active documentation (root & docs/)

| Document | What it covers |
|----------|----------------|
| [`README.md`](../README.md) | Project entry point — what PracticePro is, setup, structure |
| [`ARCHITECTURE.md`](../ARCHITECTURE.md) | System architecture: Vite/React + Capacitor frontends, Convex backend, products |
| [`RUNBOOK.md`](../RUNBOOK.md) | Operations — deploys, CI, APK releases, environment, incident playbook |
| [`PUSH_NOTIFICATIONS_SETUP.md`](../PUSH_NOTIFICATIONS_SETUP.md) | FCM/service-account setup, push dispatch pipeline, debugging |
| [`STYLE_GUIDE.md`](../STYLE_GUIDE.md) | Brand UI & style rules (spacing, layout, visual identity) |
| [`COLOR_SCHEME.md`](../COLOR_SCHEME.md) | Brand palette + CSS-variable design system (`src/index.css` mapping) |
| [`ALOAGUIDE.md`](../ALOAGUIDE.md) | ALOA (legal AI assistant) — capabilities, identity, safety |
| [`ALOA_LOGO.md`](../ALOA_LOGO.md) | ALOA/ARIA assistant mark usage |
| [`PRACTICE_PRO_LOGO.md`](../PRACTICE_PRO_LOGO.md) | PracticePro logo usage |
| [`PRACTICE_PRO_APP_MARKDOWN.md`](../PRACTICE_PRO_APP_MARKDOWN.md) | Product one-pager (business description) |
| [`DEV_TOOLKIT.md`](../DEV_TOOLKIT.md) | Developer commands, scripts, conventions |
| [`INVOICE_GENERATION.md`](../INVOICE_GENERATION.md) | Billing flow — invoices, receipts, payments |
| [`ESTATE_COMMUNITY.md`](../ESTATE_COMMUNITY.md) | Atrium estate community features (amenities, bulletin, payments) |
| [`VMS_GATEHOUSE_SOPS.md`](../VMS_GATEHOUSE_SOPS.md) | Visitor Management System operating procedures |
| [`CONFIDENTIALITY_GUIDE.md`](../CONFIDENTIALITY_GUIDE.md) | Data protection / NDPA 2023 confidentiality architecture |
| [`CONTRIBUTING.md`](../CONTRIBUTING.md) | How to contribute |
| [`CODE_OF_CONDUCT.md`](../CODE_OF_CONDUCT.md) | Code of conduct |
| [`docs/MESSAGING_UNIFICATION.md`](MESSAGING_UNIFICATION.md) | Unified messaging design (inbox tabs, sections) |
| [`docs/testing/PUSH_VERIFICATION_PROTOCOL.md`](testing/PUSH_VERIFICATION_PROTOCOL.md) | Manual hardware checklist for push categorization/dedup |
| [`docs/worklog/`](worklog/) | Monthly engineering worklog (current month + archive) |
| [`docs/adr/`](adr/) | Architecture Decision Records |
| [`docs/design/TOKENS.md`](design/TOKENS.md) | Design tokens — inventory, semantic role layer, migration batches |
| [`docs/glossary.md`](glossary.md) | Product names (Vega, Atrium, Komplete, ALOA, ARIA) & Nigerian legal/property terms |
| [`SECURITY.md`](../SECURITY.md) | Vulnerability reporting policy |
| [`CHANGELOG.md`](../CHANGELOG.md) | User-facing changelog (what shipped) |

## Where things went

- **Retired documents (root cleanup, 2026-12-03)** — the R75-era audit/remediation reports (`ATRIUM_AUDIT_R75`, `DEEP_AUDIT_R75`, the Atrium Round A2/B/F remediations, `VEGA_FINANCIAL_TRUTH_REMEDIATION`, `PRODUCT_CLAIMS_AUDIT`, `SAAS_HARDENING_PLAN`), the whole former `docs/archive/` tree (48 superseded specs/prompts/strategies/fix-logs) and the `docs/ui-audit/` screenshot sets were **deleted** — their substance survives in `worklog.md` and the four kept ui-audit findings files. Old `docs/archive/` links in history (worklog, CHANGELOG) are dead by design.
- **`upload/`, `tool-results/`, `audit-results/` sandbox dumps** (screenshots, generated images, pasted files) → untracked from git; listed in `.gitignore`, files remain only on local disks.
- **`audit-shots/`, `test-results/`** → deleted and gitignored (one-off QA evidence / Playwright output).

## Adding new documentation

1. Living docs go in `docs/` (or root for the top-level guides above) and get a row in this index.
2. Superseded docs are **removed** once their findings have shipped and the owner calls a cleanup — the worklog is the permanent record, so the file is disposable. Never leave a doc whose only content is "see <newer doc>".
3. Monthly worklog entries go to `docs/worklog/worklog-YYYY-MM.md`; user-facing ship notes to `CHANGELOG.md`.
