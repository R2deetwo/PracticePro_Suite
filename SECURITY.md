# Security Policy

## Supported surfaces

| Surface | Location | Supported |
|---------|----------|-----------|
| Production web app | `https://practice-pro-vega.vercel.app` (+ Cloudflare Worker alias) | ✅ latest |
| Main Android APK | `com.practicepro.app` — GitHub Releases (sideloaded, in-app updater) | ✅ latest version only |
| Founder Android APK | `com.practicepro.admin` — GitHub Releases | ✅ latest version only |
| Convex backend | Production deployment (`grand-starfish-982`, owner-approved cutover 2026-12-22) | ✅ latest |

Older APK versions do not receive patches — the in-app updater prompts users to the current build.

## Reporting a vulnerability

**Email: `practiceproindex@gmail.com`** (the Data Protection contact — security reports are handled by the same channel).

This is the real operational data-protection inbox resolved from the central email registry (`renderableAddress("dpo")`). The previously published `dpo@practicepro.ng` is **REJECTED — NON-EXISTENT DOMAIN (NXDOMAIN). NOT A PRACTICEPRO REQUIREMENT. DO NOT PROVISION.** A security-report alias on the owner's existing `woosh.dpdns.org` infrastructure may replace this bridge once provisioned (set `EMAIL_DPO_ADDRESS` / `VITE_EMAIL_DPO_ADDRESS`); until then the operational inbox above is the contact of record.

Please include:

1. The affected surface (web / main APK / founder APK / backend) and where you found it.
2. Step-by-step reproduction or a proof of concept.
3. Impact: what data or function an attacker could reach.

We aim to acknowledge reports within **72 hours** and will keep reporters updated on remediation progress. Please avoid public disclosure until a fix is shipped. Reports that follow coordinated disclosure are credited in the changelog on request.

## Scope

**In scope:**

- The production web application and the Android APKs listed above.
- The Convex backend: public mutations/queries/actions (identity spoofing, broken tenant/firm isolation, privilege escalation to founder, unsafe file storage access).
- HTTP routes (`convex/http.ts`): webhook signature verification, the unsubscribe token flow, portal endpoints.
- Authentication and session handling: login codes, password reset links, bearer tokens, session fixation/revocation, founder account recovery.
- Push-notification plumbing: token registration ownership, FCM payload handling.
- Payment flows: Paystack webhook processing, reference validation, proof verification.
- Sensitive data exposure: privilege work product, tenant financials, visitor logs (NDPA 2023 personal data).

**Out of scope:**

- Vulnerabilities in outdated builds no longer served by the updater.
- Self-inflicted issues on a developer's own deployment (e.g. committed debug keystores are known and deliberate — see `.gitignore` notes on `debug.keystore`).
- Social engineering, phishing, or physical attacks against users.
- Volume/rate abuse of the WhatsApp/email gateways within provider limits.
- Best-effort informational findings with no realistic impact (missing cookies on static assets, etc.).
- Reports from automated scanners without a demonstrated impact.

## Disclosure timeline

1. Report received and acknowledged (≤ 72 h).
2. Triage + severity assessment; fix developed on main behind the CI quality gate.
3. Fix deployed (web is continuous; APK fixes ship with the next build, typically within days).
4. Reporter notified; public note in `CHANGELOG.md` if user-visible.

## Known security properties (for reviewers)

- All Convex public functions resolve caller identity server-side (`resolveCaller` / `requireFounderCaller`) — client-supplied identity fields are not trusted (see `scripts/audit-identity.py`, enforced in CI).
- APK distribution is release-signed (2026-11-18): the release keystore exists only as GitHub Actions secrets (`RELEASE_KEYSTORE_BASE64` + `RELEASE_STORE_PASSWORD` + `RELEASE_KEY_PASSWORD`) and in the founder's offline backup — never in the repository. CI verifies the distribution APK is not debug-signed before publishing it (both the user APK and the founder APK). The committed `debug.keystore` is for local development only. Note: devices that previously installed a debug-signed build must uninstall it once before installing a release-signed build (Android rejects signature changes as in-place updates).
- Backend secrets (Paystack, Brevo, Chakra, Gemini, FCM service account) live only as Convex environment variables.
- Error events recorded by the backend (`error_events`) are founder-only readable.
