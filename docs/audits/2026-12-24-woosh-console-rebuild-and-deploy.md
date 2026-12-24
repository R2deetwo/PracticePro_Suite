# Woosh Workspaces console rebuild — verification and staged deployment record

Date: 2026-12-24 · Worker: `woosh-temp-mail` · Origin: `woosh.dpdns.org`
Method: production read-only capture, local rebuild, 20 unit tests + 22
Playwright interaction checks + visual captures, byte-identity pre-flight for
the deployment bundle. Production was **not modified**: the provided Cloudflare
token (`cfut_…`, id `0bcb2711a3a7dc68e74c6c3b71606d46`, verified active)
resolves reads only — every write method is rejected (405 / code 10405
"Method not allowed for this authentication scheme" on
`POST /workers/scripts`; plain 401 on `POST /workers/assets/upload`), which is
Cloudflare's response for a token without Workers Scripts:Edit. The deployment
is staged and re-runnable the moment a write-capable token exists.

## 1. What was rebuilt

The console is a dependency-free static app served by the same Worker as the
marketing site (`GET /api/*` → Worker code; everything else → ASSETS binding).
The rebuild replaces the console surface only — same origin, same design
tokens (`/style.css`, `/workspace.css` consumed unchanged), Inter / Space
Grotesk (the Google Fonts link the site already uses), teal accent `#0e8074`,
navy dark mode (`woosh.theme.v1` + `data-theme=dark`, shared with the site's
toggle), paper-plane mark, restrained cards, responsive shell (sidebar
collapses to grouped chips under 880 px).

New IA (12 tabs in 4 groups): **Overview** — Action centre (org line, six
stat chips, six readiness questions, 7-step getting-started checklist with
real done / incomplete / failed states, quick actions). **Mail** — Identities,
Messages, Delivery. **Infrastructure** — Domains & DNS, Webhooks.
**Organisation** — Applications, API keys, Usage & audit, Test runs (seam),
Access, Settings. Platform admin stays separated at `/admin` (topbar link
rendered only for `isPlatformAdmin` sessions).

Deliberate product rules carried from the approved spec:

- **Delivery is labelled provider handoff, never "delivered"**: outbound
  status `sent` renders as the badge `handoff ok`; the Delivery tab carries a
  standing note ("Status handoff ok means Woosh handed the message to the
  outbound provider. It is not a delivery receipt…"). No code path can emit
  "delivered" as a status (unit tests 05–08).
- **DNS stays read-only**: required records render as copy-to-publish blocks
  (`type`, `name = value`, purpose, Copy button); the only DNS-adjacent actions
  are Copy and the platform's Verify check. Copy states it plainly.
- **Secrets are shown once and never persisted**: org keys, application keys,
  capability tokens, SMTP secrets and webhook signing secrets open a modal
  with Copy + "I've stored it"; on close the value node is blanked. Nothing is
  written to storage or hidden fields.
- **Test runs is a documented schema/API seam only**: the tab renders the
  agreed record schema (8 fields incl. 90-day retention), the agreed routes
  (`POST/GET /api/v1/test-runs…`), two illustrative fixture rows and a
  "seam — not live" chip; no API call is made from it. The Worker table,
  routes and retention job remain owner-side until the migration is scheduled.
- Application keys can never carry `admin/*` (mirrors the platform rule).

The full previous console contract is preserved — all ~35 endpoints behind the
old UI are wired identically (`/api/auth/session|login|register|logout`,
`/api/console/orgs|session/org|org` (GET/PATCH), `domains` (+ `:id`, PATCH,
`/verify`), `identities` (+ `:id`, `:id/token`, DELETE), `apps` (+ `:ref`,
PATCH, `:slug/credentials`, `:slug/webhooks`), `messages` (+ `:id`),
`outbound?limit`, `send`, `webhooks` (+ `:id`, `/test`, `/deliveries`),
`credentials` (+ DELETE, `smtp/credentials` CRUD), `usage`, `audit?limit`).

## 2. Verification evidence

- **Unit tests: 20/20 pass** (`tests/unit/console-helpers.test.mjs`, Node
  test runner) — HTML escaping, status classes, handoff labelling (incl. the
  "no label path can ever produce 'delivered'" assertion), identity kinds and
  mailbox-quota classes, DNS row flattening, key masking, timeAgo, the IA
  contract itself (4 groups / 12 tabs incl. the seam), legacy-tab jump
  mapping, domain/slug/email validation, send and identity payload builders,
  and the admin-scope prohibition for application keys.
- **Playwright interaction checks: 22/22 pass**
  (`tests/e2e/console.interactions.mjs`, Playwright-core + Chromium against
  the local fixture harness on 127.0.0.1 — fixture mode never activates on
  production hosts). Covered: authed boot + paper-plane mark; org switcher +
  admin link for platform admins; dark-mode toggle persistence (computed navy
  `rgb(13,20,36)` background); six stat chips; six readiness answers; 7-step
  checklist + progress; checklist deep-links; quick actions; identity table +
  create + shown-once capability token + confirm-guarded suspend; message
  reader with server-extracted codes/links; handoff labelling in the outbound
  table (no badge ever contains "delivered"); send validation then successful
  handoff; delivery self-test loop mail arriving in Messages; shared platform
  domain read-only vs own-domain Detail; domain detail with 3 read-only DNS
  blocks and Verify flipping status to verified; add-domain ownership TXT
  copy block; webhook signing secret shown once + test push + delivery log;
  application key minting shown once + kill-switch with confirm; seam tab
  rendering without any API call; Access and Settings surfaces.
- **Visual captures (4)**: light + dark action centre, dark Delivery,
  light Domains — teal accent, navy dark mode, grouped sidebar, restrained
  cards; fonts fall back cleanly when the Google Fonts link is blocked in the
  sandbox (the site already ships that link on the same origin).

## 3. Production baseline captured (read-only)

- Worker settings via `GET /workers/scripts/woosh-temp-mail/settings`:
  compatibility_date `2025-06-01`; bindings `API_KEY` (secret), `ASSETS`
  (assets), `DB` (D1, `998633e2-8004-428f-938a-b29e822481a8`), `EMAIL`
  (send_email), `MAIL_DOMAIN` = `woosh.dpdns.org` (plain_text),
  `WORKSPACE_SECRET` (secret); observability enabled (head sampling 1).
  Stored at `tmp/woosh-worker-baseline/settings.json`.
- Script module `index.js` (335,243 bytes, sha256 1a2858edd88f69fc…) saved at
  `tmp/woosh-worker-baseline/worker/index.js` — routing confirmed:
  `/api/*` → legacy + Workspaces handlers, everything else →
  `env.ASSETS.fetch(request)`.
- **Complete live asset inventory (31 files)** enumerated from the sitemap +
  every page's references + candidate probes (all 404): marketing root,
  12 SEO pages, `console.html`, `admin.html`, `console-app.js`, `admin-app.js`,
  `app.js`, `widget.js`, `dev-console.js`, `vendor/dompurify.min.js`,
  `style.css`, `workspace.css`, `llms.txt`, both OpenAPI JSONs, `robots.txt`,
  `sitemap.xml`, `favicon.ico`, `apple-touch-icon.png`. (The `og-image.png`
  meta reference is a live 404 — not an asset; pre-existing, left as-is.)
- Byte-identity proof: all 28 unchanged assets re-fetched from the origin and
  sha256-compared against the deploy bundle — **identical** (HTML assets via
  their pretty-URL redirect targets, since `.html` paths 307 to
  auto-trailing-slash form).

## 4. Staged deployment (ready, awaiting a write-capable token)

`scripts/deploy_woosh_console.py` (dry run passed) re-verifies byte identity,
uploads the 31-file manifest via `POST /workers/assets/upload` (hash =
base64url sha-256, content-addressed), then `PUT`s the script with the exact
production metadata: byte-identical `index.js`, identical bindings
(secrets preserved by declaration — a redeploy does not rotate anything),
identical compatibility date and observability, and
`assets.config = {html_handling: "auto-trailing-slash", not_found_handling:
"none"}` (the observed defaults). Delta = `console.html` + `console-app.js`
replaced, `console.css` added, all else byte-identical.

`scripts/rollback_woosh_console.py --go` restores the previous console assets
(pre-captured from production) and drops `console.css` from the manifest —
a one-command, asset-only rollback.

**Blocker**: the provided `cfut_` token reads only (Workers Scripts:Read +
account read); both write endpoints reject it (405/10405 and 401). Deploy
unblocks with a user API token carrying **Workers Scripts:Edit** on account
`c50e75c1f9053416130d98b08a36f9e9` — same scripts, same one-command run. As of
this record, `GET /console` still serves the previous console (38,125-byte
`console-app.js`, no `console.css`), `/api/health` is `ok`, and the marketing
site is unchanged (22,558-byte root).

## 5. Security notes

- The token arrived pasted in chat; it was stored only in a mode-600 file
  outside the repo, referenced by path, and deleted after use. **Rotate it**
  regardless (it transited chat), and mint the replacement with exactly
  Workers Scripts:Read + Edit on the one account if deploys are to be
  delegated.
- No Woosh secret, master key, org key, inbox token or D1 content was read,
  stored or transmitted. The script module and settings contain no secret
  material (values are account-side secrets).
- No DNS, mail, provider or Worker setting was changed; no endpoint outside
  GET was exercised against `woosh.dpdns.org` itself.

## 6. Deploy completed (2026-12-24 05:14 UTC) — "read-only token" verdict withdrawn

- **Correction**: the token was never read-only. Functional probes prove
  **Workers Scripts:Edit** was present all along: a throwaway script
  (`zz-perm-probe-cfut`, no bindings, separate name) was **created (HTTP 200)
  and deleted (HTTP 200)** before the deploy, and the production PUT then
  succeeded first try after the two fixes below. The §4 "reads only" blocker
  paragraph is withdrawn; the rotation advice in §5 stands unchanged.
- **Root cause of the original 405/10405 + 401 write failures** — the Workers
  assets REST flow changed under us, verified against wrangler 4.177's bundled
  source: the account-level `POST /workers/assets/upload` no longer takes
  API-token auth (bare-text `401 Unauthorized`; its auth is now the
  upload-session JWT) and the old multipart manifest+files shape is gone.
  The working flow is: `POST /workers/scripts/{name}/assets-upload-session`
  with `{path: {hash, size}}` (path has a leading slash; hash =
  blake3(base64(file)+extension).hex[:32]) → upload missing hashes to
  `/workers/assets/upload?base64=true` with `Authorization: Bearer
  <session-jwt>` → PUT the script with the returned completion JWT. The
  session endpoint validated the manifest server-side and reported exactly
  **3 of 31 hashes missing** (the three console files) — hash-level proof the
  other 28 assets were already stored byte-identical.
- **Second fix found en route**: upload metadata must NOT declare
  `secret_text` bindings (wrangler filters them out; declaring one without
  `text` fails with 10021 "invalid or missing text property for binding
  WORKSPACE_SECRET"). Secrets are preserved server-side across uploads —
  confirmed post-deploy: `API_KEY` + `WORKSPACE_SECRET` still bound, plus
  `DB` (d1 `998633e2-8004-428f-938a-b29e822481a8`), `EMAIL` (send_email),
  `MAIL_DOMAIN`, `ASSETS`; compatibility_date 2025-06-01.
- **Shipped**: deployment `cb34f98d8ef248efb73be2007933e6af`, modified
  2026-12-24T05:14:34Z. Replaced `console.html` (17,614 B), `console.css`
  (7,521 B), `console-app.js` (57,763 B); worker module byte-identical to the
  baseline (335,243 B, present whole in the deployed 335,426-B bundle).
- **Post-verification**: 30/31 public assets byte-match the bundle. The
  exception is the `/robots.txt` serving path, which returns Cloudflare's
  zone-level **Content-Signals merged** robots.txt (9,879 B) — a zone feature
  (AI crawl control) outside the Worker; the stored robots asset is unchanged
  (snapshot == bundle, 6,621 B) and the site's own rules + sitemap line remain
  in the merged output. `/console` now serves the new console (57,763-byte
  console-app.js with console.css present).
- The deploy script (`scripts/deploy_woosh_console.py`) now implements the
  session flow (blake3 manifest, session-JWT uploads, secret-safe metadata);
  the one-command deploy/rollback story is unchanged. The token was again
  used only from the mode-600 file and deleted after this session; **rotate
  it** — it has now transited chat twice.
