# PracticePro Vega — E2E Draft (DO NOT RUN)

**Status: DRAFT ONLY — NOT EXECUTED.**  
**Scope:** Future Vega legal-practice workflow coverage. This file is separate from the Atrium test programme. Do not include these tests in Atrium Playwright projects, CI triggers, package default test scripts or the current test run.

## 1. Test personas

Use only after the Vega test environment is separately approved and isolated:

- Founder — platform-level access and founder-only dashboard/actions.
- Firm Admin — firm settings, users, invitations, billing and workspace administration.
- Lawyer — matters, drafting, documents, calendar, tasks, billing and client communications.
- Paralegal — assigned matters/tasks and only the permitted document/process functions.
- External Counsel — invited, scoped access to only the matter(s) and documents explicitly shared with them.
- Client — individual client-portal account, isolated from other clients and internal staff records.

Do not assume the access boundaries; derive the exact permission matrix from `UserRole`, `usePermissions`, backend guards and portal access functions before writing assertions.

## 2. Authentication and account lifecycle

1. Public Vega route and branding resolve correctly; Atrium-only estate screens do not appear.
2. Sign-in, invalid password, locked/pending user, MFA, password setup/reset, expired/revoked session, refresh and logout.
3. Staff invitation, acceptance, duplicate invite, resend, revoke, user deactivation and session invalidation.
4. Founder route is denied to every non-Founder role; firm Admin cannot cross into platform founder controls.
5. External Counsel invitation is matter-scoped, expires/revokes correctly and cannot discover other matters.
6. Client invitation and portal activation use the actual client portal route and client session; no resident/tenant portal behaviour is assumed.

## 3. Lawyer and firm operations

1. Dashboard, attention list, filters, counts and deep links.
2. Matter creation/editing, reference number uniqueness, client/contact linking, parties, opposing counsel, court/judicial division, status, stage, assignments, permissions and archive/restore.
3. Matter workflow stages, checklist completion, tasks created from process events, deadline computation and calendar/diary consistency.
4. Court event creation/editing, adjournment changes, reminders, filing/service events, proof upload and computed deadline refresh.
5. Document creation, upload, preview, version history, restore, comments, folder permissions, client sharing and signature request/completion.
6. DraftPro/editor autosave, unsaved-change protection, close/reopen, export/print, template selection and generated document persistence.
7. Time entry, expense, invoice generation, invoice approval/issue, partial payment, receipt, trust/client money boundaries and financial audit/void lifecycle.
8. Contact create/edit/merge/archive, duplicate handling and correct client/matter relationships.
9. Tasks create/assign/reassign/status/priority/due date/checklist and permission-aware visibility.
10. Calendar events, reminders, recurring items where supported, sync integrations only in sandbox, and timezone display.
11. Messaging, direct conversations/channels, attachments, read state, notification badges and automated communications.
12. Settings, templates, workflows, bank details, tax preferences, subscription/plan gates, portal settings and user access.
13. ALOA/AI features only with synthetic legal text and approved non-production API configuration; assert transparent errors, no invented citations, appropriate disclaimers and no cross-firm memory leakage.
14. Legal research/source ingestion only with approved test fixtures; citations and source links must be traceable; do not depend on live external legal services unless sandboxed.

## 4. Client portal journey

1. Client receives invite, sets password, logs in and sees only their linked client/matter records.
2. Client dashboard/activity, matter milestones, permitted documents, document review/signature actions and KYC requests.
3. Client message/reply and attachments; unread/read state and staff response.
4. Client service request/intake flow, status, cancellation where supported and confirmation email.
5. Invoice view and payment initiation using sandbox only; proof upload, receipt and payment status.
6. Client cannot view internal notes, drafts, privileged staff communications, unshared documents, other clients, other matters or firm settings.
7. Password reset, session expiry, logout, consent and portal terms.

## 5. Cross-role legal workflow journeys

1. Lawyer creates matter → assigns Paralegal → Paralegal completes assigned task → Lawyer sees update.
2. Lawyer shares a document → Client receives portal notification → Client views/reviews/signs where requested → audit trail reflects each transition.
3. Lawyer creates client invoice → Client sees it → test payment/proof submitted → staff verifies → receipt/ledger state updates without duplicate financial entries.
4. Lawyer invites External Counsel to one matter → External Counsel accepts → reads permitted material → cannot access a second unshared matter → invite is revoked and session access ends.
5. Court event/service entry → computed deadline appears in the matter and diary → task/reminder generated exactly once → changing the source event updates or retires the dependent records correctly.

## 6. Security and data integrity

- Staff, client and external-counsel API boundaries; valid bearer-session checks; invalid/revoked token handling.
- Firm isolation and matter-level access; direct-ID guessing; hidden UI controls must also be denied by the backend.
- Folder and document share permissions; client access only to explicitly shared files.
- Financial lifecycle and duplicate-submit/idempotency behaviour.
- Audit logs, actor attribution, timestamp consistency and no PII/secrets in console or report artifacts.
- Upload MIME/size limits, unsafe file handling and storage ownership.
- AI/research leakage tests across firm and matter boundaries.

## 7. Execution gate — future only

Before this draft can be turned into executable tests:

1. Obtain an isolated Vega staging frontend and separate staging Convex deployment.
2. Create synthetic test firms, staff, clients, matters and document fixtures.
3. Verify current role permissions in both frontend and backend; update this matrix if the code changed.
4. Use an approved test email/payment/AI environment; never use production credentials or real client data.
5. Create a dedicated `playwright.vega.config.ts` with mandatory `VEGA_E2E_ENV=staging` and explicit `VEGA_E2E_BASE_URL`; fail closed for all other origins.
6. Persist sanitised run/event results and Playwright artifacts in a separate Vega test namespace.

**Explicit instruction for the current Atrium task:** do not execute, import, discover, or trigger this draft. No Vega test was run as part of creating this document.
