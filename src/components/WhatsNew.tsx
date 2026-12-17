
import React, { useEffect, useState } from 'react';
import { useIsProperty } from '../contexts/ProductContext';

import { Z_CLASS, Z_TIERS } from '../overlays/constants';
// ─── GLASSMORPHIC ICON SET ──────────────────────────────────────────────────
// A consistent icon vocabulary tied to app sections.
// Each icon uses a glassmorphic pill wrapper so they match the card aesthetic.

const IconPill: React.FC<{ children: React.ReactNode; color: string }> = ({ children, color }) => (
    <span style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '32px',
        height: '32px',
        flexShrink: 0,
        borderRadius: '10px',
        background: `rgba(${color}, 0.15)`,
        border: `1px solid rgba(${color}, 0.3)`,
        backdropFilter: 'blur(6px)',
    }}>
        {children}
    </span>
);

// Brain / AI Memory
const IconBrain: React.FC = () => (
    <IconPill color="139, 92, 246">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="rgb(167,139,250)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9.5 2A2.5 2.5 0 0 1 12 4.5v15a2.5 2.5 0 0 1-4.96-.44 2.5 2.5 0 0 1-2.96-3.08 3 3 0 0 1-.34-5.58 2.5 2.5 0 0 1 1.32-4.24 2.5 2.5 0 0 1 1.98-3A2.5 2.5 0 0 1 9.5 2Z" />
            <path d="M14.5 2A2.5 2.5 0 0 0 12 4.5v15a2.5 2.5 0 0 0 4.96-.44 2.5 2.5 0 0 0 2.96-3.08 3 3 0 0 0 .34-5.58 2.5 2.5 0 0 0-1.32-4.24 2.5 2.5 0 0 0-1.98-3A2.5 2.5 0 0 0 14.5 2Z" />
        </svg>
    </IconPill>
);

// Semantic Search
const IconSearch: React.FC = () => (
    <IconPill color="99, 102, 241">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="rgb(129,140,248)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.35-4.35" />
            <path d="M8 11h6M11 8v6" />
        </svg>
    </IconPill>
);

// Shield / Privacy / Multi-tenancy
const IconShield: React.FC = () => (
    <IconPill color="34, 197, 94">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="rgb(74,222,128)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            <path d="m9 12 2 2 4-4" />
        </svg>
    </IconPill>
);

// Document / Files
const IconDocument: React.FC = () => (
    <IconPill color="251, 146, 60">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="rgb(251,191,36)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
            <line x1="16" y1="13" x2="8" y2="13" />
            <line x1="16" y1="17" x2="8" y2="17" />
        </svg>
    </IconPill>
);

// Calendar / Events
const IconCalendar: React.FC = () => (
    <IconPill color="56, 189, 248">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="rgb(125,211,252)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
            <line x1="16" y1="2" x2="16" y2="6" />
            <line x1="8" y1="2" x2="8" y2="6" />
            <line x1="3" y1="10" x2="21" y2="10" />
        </svg>
    </IconPill>
);

// Bolt / Performance
const IconBolt: React.FC = () => (
    <IconPill color="250, 204, 21">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="rgb(250,204,21)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
        </svg>
    </IconPill>
);

// Theme / Appearance
const IconTheme: React.FC = () => (
    <IconPill color="236, 72, 153">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="rgb(244,114,182)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z" />
        </svg>
    </IconPill>
);

// Portal / Doorway
const IconPortal: React.FC = () => (
    <IconPill color="59, 130, 246">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="rgb(96,165,250)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <path d="M9 3v18" />
            <path d="M9 9h6" />
            <path d="M9 15h4" />
        </svg>
    </IconPill>
);

// Pen / Drafting
const IconPen: React.FC = () => (
    <IconPill color="245, 158, 11">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="rgb(251,191,36)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
            <path d="m15 5 4 4" />
        </svg>
    </IconPill>
);

// Chat / Messages
const IconChat: React.FC = () => (
    <IconPill color="16, 163, 74">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="rgb(74,222,128)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
    </IconPill>
);

// Icon map — use these in CHANGELOG entries by name
export const FEATURE_ICONS: Record<string, React.FC> = {
    brain: IconBrain,
    search: IconSearch,
    shield: IconShield,
    document: IconDocument,
    calendar: IconCalendar,
    bolt: IconBolt,
    theme: IconTheme,
    portal: IconPortal,
    pen: IconPen,
    chat: IconChat,
};

// ─── CHANGELOG DATA ──────────────────────────────────────────────────────────
// Add new entries at the TOP. Bump the version for every release.
// Use 'icon' to pick from FEATURE_ICONS above.
//
// ─── PERIODIC UPDATE SYSTEM ──────────────────────────────────────────────────
// What's New entries should be consolidated periodically:
// - Major features ship as a single entry covering all changes in that release
// - Minor fixes/patches do NOT get their own What's New entry — they're
//   folded into the next major entry
// - The user should never see more than one What's New popup per release
// - Entries should be concise: title + 1-line description + 3-8 feature bullets
// - Each feature bullet should be 1-2 sentences max
// - Don't overwhelm users — 3-5 bullets is the sweet spot
export const CHANGELOG: ChangelogEntry[] = [
    {
        // 2026-12-16 (owner direction): the Estate Operations page was rebuilt
        // after the owner found it unreadable — four cards of explanation sat
        // above the work. The checklists now come first, they are tickable per
        // period, and the reference material sits below them, collapsed.
        id: 'v1.24.0',
        version: '1.24.0',
        date: '2026-12-16',
        title: 'Estate Operations, Rebuilt Around The Work',
        description: 'The operations page now opens on the duties themselves — tickable per week, month, quarter and year — with the reference material moved below the work and rewritten in plain language.',
        features: [
            { icon: 'calendar', label: 'The Work Comes First', text: 'No more explanation wall at the top of the page. You land on this week\'s checks, then the month, the quarter and the year — each with a progress bar showing what is left.', productScope: 'atrium' },
            { icon: 'bolt', label: 'Tick It Off, It Resets Itself', text: 'Every checklist item is tickable. A tick counts for the current period only, so Monday\'s work clears when the next week starts — no stale ticks, nothing to reset by hand.', productScope: 'atrium' },
            { icon: 'shield', label: 'Plain Words, Same Duties', text: '"Who runs this estate" replaces the operating-model essay, and the duties read the way an estate manager speaks. The PM, FM and security reference is still there — one tap away, below the work.', productScope: 'atrium' },
        ],
    },
    {
        // 2026-12-15 (owner brief): research notes polish, the Atrium
        // operations cadence workspace, the PWA identity fix, hover-reveal
        // row actions, the Units tab declutter, and the 90-day gate-log
        // retention model.
        id: 'v1.23.0',
        version: '1.23.0',
        date: '2026-12-15',
        title: 'Estate Operations, Calm Lists & A Stable Install Identity',
        description: 'A unified PM/FM/CSO operations workspace with role lenses and cadence checklists, notes that save fast and never vanish, quieter lists with hover-reveal actions, a decluttered Units tab, and PWA installs that stop asking you to review logos.',
        features: [
            { icon: 'calendar', label: 'Estate Operations (PM · FM · CSO)', text: 'One unified workspace — never separate PM and FM pages. Lens pills (All/PM/FM/Shared) default to your operational role; per-estate shared-peer or merged operating model; weekly→annual cadence checklists whose every item creates a real task; the CSO security reporting line; and honest notification-routing guidance.', productScope: 'atrium' },
            { icon: 'pen', label: 'Notes That Behave', text: 'Save to Note says Save Note (never "Archive"), finishes fast with a real loading state, and can never hang. Single-page notebooks open directly in the editor; the Pages column collapses for full-width reading; orphaned sub-pages are rescued so nothing goes invisible.', productScope: 'vega' },
            { icon: 'theme', label: 'Quieter Lists, Hover-Reveal Actions', text: 'Row actions on matter and property cards hide at rest and appear on hover or keyboard focus (touch devices always show them). The property card\'s Expired chip now jumps straight to expired units in the Units tab — filtered, highlighted, with a "more expired below" pointer.', productScope: 'atrium' },
            { icon: 'portal', label: 'A Decluttered Units Tab', text: 'The filter pill row is gone: search (press /), Group, Console/Cards and a prominent + Add Unit stay; every secondary filter moved into a three-dots menu with a count badge. Search now covers status and lease terms, and a zero-result search keeps the console on screen instead of blanking it.', productScope: 'atrium' },
            { icon: 'shield', label: '90-Day Gate Log Retention', text: 'Security and gatehouse logs are retained for 90 days by default (30–180 per estate), purged on schedule with audit rows — and residents can clear their own pass-history view without ever touching the estate\'s security record. NDPA 2023 storage-limitation posture, documented in the Privacy Policy.', productScope: 'atrium' },
            { icon: 'bolt', label: 'PWA Installs Stop Churning', text: 'Each surface (PracticePro, Komplete, Residents\'/Clients\' Portal) installs under its own stable identity — switching workspaces or themes inside the app no longer triggers Chrome\'s "Review logo and name updates" dialog. Update checks and What\'s New keep everyone current on web and APK.', productScope: 'vega' },
        ],
    },
    {
        id: 'v1.22.0',
        version: '1.22.0',
        date: '2026-09-12',
        title: 'PDF Receipts, Partial Payments & A Professional Letterhead',
        description: 'Receipt emails now carry the actual PDF document, every email links residents straight into their own portal, partial payments are supported (and optional), and your firm can finally sign correspondence with its legal form and your professional title.',
        features: [
            { icon: 'document', label: 'The Receipt IS the Attachment', text: 'Receipt emails now attach the official receipt as a PDF — the same document the resident sees in their portal. No more wondering whether the email itself is the receipt or just a pretty summary: the attachment is the record.', productScope: 'atrium' },
            { icon: 'portal', label: 'Emails Link to THEIR Portal', text: 'Every receipt email and rent reminder carries an "Open your resident portal" button that lands the resident in their own portal — payment history, receipts, notices and requests in one place. The link even prefills their email at sign-in.', productScope: 'atrium' },
            { icon: 'bolt', label: 'Partial Payments (Your Choice)', text: 'Residents can pay part of a charge: the amount banks onto the cycle, the pill reads "Partially Paid" with the remaining balance, and a top-up that completes it settles the cycle and issues the receipt. Prefer full-settlement only? Switch partials off in Automation → Billing Policies — that is also where the late-payment fine lives.', productScope: 'atrium' },
            { icon: 'shield', label: 'The Fine for Default, Surfaced', text: 'Set a late-fee rate in Automation → Billing Policies and the payment drawer shows exactly what accrues per defaulting cycle — the counterweight for persistently late payers — collected at settlement.', productScope: 'atrium' },
            { icon: 'pen', label: 'Your Legal Letterhead', text: 'Onboarding (and Firm Settings) now ask for your organization\'s legal form — Ltd, PLC, Cooperative, The Estate of X, and more — plus your own professional title: Property Manager, Facilities Manager, Property Administrator, or your own words. Both appear in the app header and on every receipt you issue.', productScope: 'atrium' },
            { icon: 'theme', label: 'A Smarter Resident Directory', text: 'Editing a resident\'s email now keeps their contact record current instead of silently drifting stale, and the "linked to existing contacts" message only appears when something actually changed — no more cryptic toasts on every save.', productScope: 'atrium' },
        ],
    },
    {
        id: 'v1.21.0',
        version: '1.21.0',
        date: '2026-09-12',
        title: 'Billing That Tracks Itself, Advance Payments & Email Receipts',
        description: 'The unit billing timeline is now a live ledger — rent, service charge and minimum vend track every cycle, advance payments issue one receipt for the whole range, and receipts reach residents by email while WhatsApp is paused. AI answers now carry visible trust signals.',
        features: [
            { icon: 'calendar', label: 'A Billing Timeline That Moves', text: 'Every unit shows a month-by-month strip for rent, service charge and minimum vend. Each cycle is a clickable pill with its own status, payment history and receipt — and the pills advance on their own as months pass instead of freezing after setup. Billing can be monthly, quarterly, twice a year or yearly.', productScope: 'atrium' },
            { icon: 'shield', label: 'Paid Is Paid — Late or Not', text: 'A cycle settled after its due date no longer inflates "due" and "overdue" counts. Late payments keep their amber flag in the history so you still see exactly who paid late, but a fully-paid unit reads CLEAR with zero outstanding.', productScope: 'atrium' },
            { icon: 'bolt', label: 'Advance Payments, One Receipt', text: 'When a resident pays months ahead, log it right from the payment drawer: pick how many cycles the payment covers and ONE receipt is issued for the whole range — marked "paid in advance" with the exact months it covers, not six separate receipts. A fully advance-paid unit reads CLEAR.', productScope: 'atrium' },
            { icon: 'document', label: 'Receipts That Never Fail Mid-Flight', text: 'Receipt issuance was re-ordered so delivery comes first: once a receipt reaches the resident\'s portal, a logging hiccup can no longer report it as failed or drop its receipt number. Manual retry is one click away in the payment drawer.', productScope: 'atrium' },
            { icon: 'chat', label: 'Receipts by Email', text: 'While the WhatsApp gateway is paused, receipts, service-charge alerts and rent reminders are emailed to residents automatically — best-effort alongside the portal copy, with the sending firm\'s name on the envelope so it always looks official.', productScope: 'atrium' },
            { icon: 'brain', label: 'AI Answers Carry Trust Signals', text: 'Every ALOA/ARIA answer now shows a non-dismissible Review Required banner, a confidence score with the evidence behind it, and inline warnings on citations the model could not verify — all written to a firm-scoped audit trail you can inspect later.' },
            { icon: 'portal', label: 'Email Bulk Rent Reminders', text: 'The Automation Center can email rent reminders to every tracked unit\'s resident in one pass, with honest per-recipient status so you know exactly who was reached and who needs a follow-up.', productScope: 'atrium' },
        ],
    },
    {
        id: 'v1.20.0',
        version: '1.20.0',
        date: '2026-08-14',
        title: 'VMS Add-On Billing, Team Deactivation & Smarter ALOA Drafts',
        description: 'A paid Visitor Management System add-on with 30-day trial, soft-deactivation for team members, per-conversation ALOA draft persistence, and a role-based Terms of Service consent engine.',
        features: [
            { icon: 'portal', label: 'VMS Add-On with 30-Day Trial', text: 'Atrium firms can now start a 30-day free trial of the Visitor Management System add-on. Residents generate 6-digit visitor codes; gatekeepers verify at the gatehouse terminal. Billing gate blocks code generation if the trial has expired or the add-on is inactive.', productScope: 'atrium' },
            { icon: 'shield', label: 'Team Member Deactivation', text: 'Admins can now soft-deactivate team members instead of hard-deleting them. Deactivated users cannot log in and are filtered out of task assignment, but their historical contributions (matters, tasks, messages) remain attributed to them. A "Deactivated" badge appears in the team directory with one-click reactivation.' },
            { icon: 'brain', label: 'ALOA Per-Conversation Drafts', text: 'Switching between ALOA conversations no longer loses your typed text. Each conversation now has its own draft slot — start a message in one chat, switch to another, and your draft is preserved when you switch back.' },
            { icon: 'pen', label: 'Inline Unit Muting', text: 'Mute or reactivate property units directly from the unit tab strip in Edit Property — no more scrolling to the bottom of the form. A bell-off icon appears next to each unit tab; click it to hide the unit from the workspace without deleting its ledger history.' },
            { icon: 'chat', label: 'Support Thread Deletion', text: 'Users can now delete their own support threads from the System Inbox. Threads are soft-deleted (preserved for audit) and hidden from both user and admin inboxes. The founder can restore deleted threads if needed.' },
            { icon: 'shield', label: 'Role-Based Terms of Service', text: 'Terms of Service acceptance is now tracked per user role (founder, admin, lawyer, paralegal, portal user). When only one role\'s terms change, only affected users see the re-acceptance prompt — no more bothering everyone for a portal-only update.' },
            { icon: 'bolt', label: 'Native Dictation Repair', text: 'The Note Editor\'s voice-to-text now auto-restarts on transient errors (up to 5 attempts), preserves your cursor position mid-dictation, and no longer steals focus from the microphone indicator. Long-form dictation sessions are no longer interrupted by brief network blips.' },
            { icon: 'theme', label: 'Resident Portal Legibility', text: 'Portal text sizes bumped globally (9-10px → 11-12px) for WCAG AA compliance. The font-size A−/A+ control is now visible on mobile. Hero cards merged outstanding balances into the header to save vertical space and bring key actions above the fold.' },
        ],
    },
    {
        id: 'v1.19.0',
        version: '1.19.0',
        date: '2026-07-27',
        title: 'Top-Tier Messaging, Task Intelligence & Dark Mode Polish',
        description: 'A unified messaging hub, intelligent task assignment with multi-channel notifications, and a complete dark-mode audit across every modal.',
        features: [
            { icon: 'chat', label: 'Unified Conversations Inbox', text: 'Team chat, portal messages, tickets, and client communications now live in one unified inbox. Color-coded badges (Team, Portal, Ticket, Request) let you see every conversation type at a glance. Click any conversation to open it inline — no tab switching.' },
            { icon: 'brain', label: 'Smart Presence & Inactivity', text: 'Team member avatars in the header show green when active, grey when inactive, with "Last seen Xm ago" on hover. No more guessing who\'s actually online.' },
            { icon: 'bolt', label: 'Auto-Expanding Chat Input', text: 'Every chat input now expands line-by-line as you type (up to 3 lines), then scrolls internally. Enter creates a new line, Shift+Enter sends. Consistent across team chat, ALOA, research, and portal replies.' },
            { icon: 'shield', label: 'Task Segmentation & Assignment', text: 'Tasks are now segmented: Internal Team, Client, or Resident. Assignees are mandatory. External stakeholders get email + WhatsApp notifications (with fallback). A "Pending Review" column lets you verify external work before closing.' },
            { icon: 'pen', label: 'Message Context Menu', text: 'Hover any chat message for Copy, Edit (own messages only), and Delete (own messages only). The menu uses fixed positioning so it\'s never clipped by the scroll area.' },
            { icon: 'theme', label: 'Complete Dark Mode Audit', text: 'Every modal in the app — 36 files — now has proper dark mode variants. No more bright white modals appearing in dark theme. The shared Modal primitive, all form modals, and every dialog box are fully dark-mode aware.' },
        ],
    },
    {
        id: 'v1.18.0',
        version: '1.18.0',
        date: '2026-07-22',
        title: 'Enterprise Onboarding, Court Date Reminders & Reliable Team Chat',
        description: 'Enterprise onboarding, court date reminders, reliable team chat, retainer automation, and more.',
        features: [
            { icon: 'shield', label: 'Multi-Tenant Enterprise Onboarding', text: 'Firms can now invite multiple team members (Admins, Lawyers, Paralegals, Managers) with role-based permissions. Pending invites show in a dedicated queue until an admin grants access. Team messages are scoped per-firm — no cross-tenant data leakage.' },
            { icon: 'calendar', label: 'Court Date Reminders', text: 'Paid plans (Growth and above) get automatic WhatsApp reminders 7, 3, and 1 days before every court date, delivered to the lawyers assigned to the matter. Built with a duplicate-prevention guard so rescheduled matters never spam you. Visible on the matter card and in the calendar module.', productScope: 'vega' },
            { icon: 'chat', label: 'Reliable Team Chat Notifications', text: 'We replaced the old two-step save-message-then-save-notification client flow with a single server-side mutation. If the message lands, the recipient\'s bell badge is guaranteed. This also fixes the bug where replies inside an existing conversation never triggered a notification.' },
            { icon: 'bolt', label: 'Premium Retainer Automation', text: 'Vega Growth+ firms can configure retainer billing frequency (Weekly, Monthly, Quarterly, Bi-Annually, Annually) per matter. The system auto-stages draft invoices, which surface in the new Billing Monitor — approve and send, pause to edit, skip a cycle, or retry failed sends.', productScope: 'vega' },
            { icon: 'shield', label: 'Paystack-Ready Billing Engine', text: 'A new provider abstraction layer powers the billing system. Manual provider is live by default; Paystack is wired and dormant, ready to flip on. Webhooks are routed through a single trusted endpoint with idempotency keys to prevent double-charges.' },
            { icon: 'portal', label: 'APK Update Notifications', text: 'Android users now see a banner when a new APK is available, with a one-tap install. A version manifest exposes build SHA and health status so the app never prompts you to refresh into a known-broken build.' },
            { icon: 'theme', label: 'Layout-Aware Onboarding Tour', text: 'The in-app tour now adapts to mobile and desktop independently. Mobile users get a bottom-sheet anchored above the nav bar with thumb-friendly tap targets; desktop users get a side-anchored tooltip with an arrow. Viewport changes mid-tour are handled gracefully.' },
            { icon: 'document', label: 'Comprehensive Usage Policy', text: 'A new 15-section Usage Policy covers acceptable use, account security, AI features, portal access, communication, payments, IP, compliance (NDPA 2023), and Nigerian governing law. Linked from the footer alongside the existing Terms and Privacy Policy.' },
        ],
    },
    {
        id: 'v1.17.0',
        version: '1.17.0',
        date: '2026-07-12',
        title: 'ALOA Research Mode, DraftPro Upgrades & Document Export',
        description: 'Major AI enhancements including a dedicated Research mode with multi-step reasoning and citations. DraftPro gets watermarks, focus mode, configurable page numbering, and DOCX export. Live web querying lets ALOA read external URLs.',
        features: [
            { icon: 'brain', label: 'ALOA Research Mode', text: 'New 4th AI mode (Auto/Flash/Pro/Research) with multi-step reasoning, jurisdiction detection, inline citations, and anti-hallucination guardrails. Dynamic status messages replace the static "Thinking…" placeholder.' },
            { icon: 'search', label: 'Live Web Querying', text: 'Paste a URL into ALOA chat and the AI fetches and reads the page content — no more copy-pasting text from external websites. Handles paywalls and errors gracefully.' },
            { icon: 'pen', label: 'DraftPro: Watermarks & Page Numbers', text: 'Add DRAFT, CONFIDENTIAL, or WITHOUT PREJUDICE watermarks. Page numbers are now fully configurable — toggle on/off, choose position, format, and starting number.' },
            { icon: 'pen', label: 'DraftPro: Focus Mode & DOCX Export', text: 'Press F11 to hide the ribbon for distraction-free drafting. Export documents directly as .docx files that open in Microsoft Word or Google Docs.' },
            { icon: 'shield', label: '2FA Lockout Prevention', text: 'Admins can now disable 2FA for locked-out users from Account Recovery. Users see a clear warning with recovery instructions when 2FA is enabled.' },
            { icon: 'bolt', label: 'User Management Separation', text: 'Team members (Admin/Lawyer/Paralegal) and portal users (Clients/Residents) are now in separate lists — team in Firm Settings, portal users in Portal Access.' },
            { icon: 'theme', label: 'Settings Cleanup', text: 'Removed product type selector, invoice color picker, ChakraHQ pricing tiers, and duplicate changelog from AI settings. Notifications consolidated into one place.' },
        ],
    },
    {
        id: 'v1.16.0',
        version: '1.16.0',
        date: '2026-07-08',
        title: 'AI Upgrades, Trust Accounting & Visitor Management',
        description: 'Major AI improvements including file uploads in chat, PII Shield visibility, color-coded placeholders, and litigation document skeletons. New Trust Account module and Visitor Management System for gated estates.',
        features: [
            { icon: 'chat', label: 'File Uploads in AI Chat', text: 'Attach documents, images, and PDFs directly in ALOA/ARIA chat. Files render as thumbnails or file chips in the conversation.' },
            { icon: 'shield', label: 'PII Shield Badge', text: 'When PII is detected, a visible badge shows exactly what was redacted from the message text before it is sent to the AI provider — with expandable details showing masked previews and replacements. Extracted attachment text is redacted the same way; image and scanned files are transmitted for analysis as-is (the badge says so).' },
            { icon: 'pen', label: 'Color-Coded Placeholders', text: 'DraftPro placeholders are now color-coded by category: blue (parties), purple (dates), green (financial), teal (location), rose (court), indigo (firm), amber (free text).' },
            { icon: 'bolt', label: 'Auto-Fill from Matter', text: 'Fill Blanks modal now has an "Auto-fill from matter" button that pulls client name, suit number, court name, and firm details automatically.' },
            { icon: 'document', label: 'Litigation Skeletons', text: '8 Nigerian litigation document templates with mandatory boilerplate, section ordering, and never-omit checklists: Affidavit, Motion on Notice, Motion Ex Parte, Statement of Claim/Defence, Witness Statement, Written Address, Recovery of Premises.' },
            { icon: 'shield', label: 'Trust Accounting', text: 'Toggleable trust account ledger in Financials. Record deposits, withdrawals, and transfers with running balance tracking. Enable in Settings → Firm.' },
            { icon: 'portal', label: 'Visitor Management System', text: 'Gated estate residents generate 6-digit visitor access codes. Gatekeepers verify at the gate with a lightweight interface. Codes can be shared straight to WhatsApp, with offline fallback and grace periods.' },
            { icon: 'bolt', label: 'AI Request Queue', text: 'Deterministic sequential processing — no more race conditions or out-of-order responses. 15-second timeout prevents UI freezes on mobile.' },
        ],
    },
    {
        id: 'v1.15.0',
        version: '1.15.0',
        date: '2026-06-23',
        title: 'Unified Messaging Engine, Portal Redesign & Ticketing System',
        description: 'A complete overhaul of the portal experience and messaging system. Portal users now have a premium card-based dashboard, individual ticket management within conversations, and the ability to cancel requests with notes. The admin side gets a unified All Conversations inbox with inline ticket controls, delegation to team members, sub-threading per ticket, and smart notification delivery.',
        features: [
            { icon: 'portal', label: 'Premium Portal Dashboard', text: 'Both Client and Resident portals now feature a card-based dashboard with hero card, financial summary, quick services grid, and recent activity — emulating a premium executive planner aesthetic.' },
            { icon: 'chat', label: 'Unified All Conversations', text: 'Team Chat and WhatsApp & Email tabs have been merged into a single All Conversations stream. Every dialog — portal messages, tickets, internal team chat, and sent scheduled messages — lives in one unified inbox with color-coded type badges and role filters.' },
            { icon: 'bolt', label: 'Inline Ticket Controls', text: 'Ticket status pills (Received → Progress → Addressed → Closed) and assign-to-team-member dropdowns are now embedded directly inside the message bubble that originated the ticket. No more split-view redundancy. Each ticket in a conversation has independent controls.' },
            { icon: 'shield', label: 'Sub-Threading Per Ticket', text: 'Admins can reply within a specific ticket\'s sub-thread, keeping multiple issues in one conversation neatly organized. Threaded replies render as indented sub-threads beneath the originating ticket message.' },
            { icon: 'pen', label: 'Portal Request Cancellation', text: 'Portal users can cancel their own open tickets and service requests with a required reason note. The admin is automatically notified via a portal message in the conversation thread.' },
            { icon: 'portal', label: 'Image & Video Uploads', text: 'Portal users can attach photos, short videos, and PDFs to their service requests. Image attachments render as thumbnails in the conversation thread. Especially useful for maintenance tickets showing the issue visually.' },
            { icon: 'theme', label: 'Platinum Calendar', text: 'The calendar module has been overhauled with a premium aesthetic: soft grid lines, pill-shaped event indicators, a pulsing current-time playhead with timestamp badge, and golden-ratio spacing throughout.' },
            { icon: 'shield', label: 'Haptic Feedback & Biometric Unlock', text: 'The Android APK now supports haptic feedback on button taps, tab changes, and form submissions. Biometric unlock (fingerprint/face) is available after enabling Remember Me on login.' },
            { icon: 'bolt', label: 'Smart Notification Delivery', text: 'When a portal user submits a ticket or message, admins receive an in-app notification AND an email — but only if push notifications aren\'t enabled. Smart delivery: push OR email, not both. New notification types for all portal inbound events.' },
        ],
    },
    {
        id: 'v1.14.0',
        version: '1.14.0',
        date: '2026-06-11',
        title: 'DraftPro Clipboard Fix & Portal Login Overhaul',
        description: 'DraftPro now copies cleanly to Microsoft Word and Google Docs with bold, italic, and underline formatting preserved — no more dark background rectangles. Portal login pages now authenticate directly and sport a refined brand-consistent header.',
        features: [
            { icon: 'pen', label: 'Clean Copy to Word', text: 'Select text in DraftPro, copy it, and paste directly into Word or Google Docs. Formatting carries over cleanly — bold, italic, underline, font family, and font size are all preserved. No need for "Paste Plain Text" anymore.' },
            { icon: 'shield', label: 'Placeholder Print Guard', text: 'DraftPro now blocks printing until every blank placeholder in your document is filled. You will never accidentally print or send a document with unfilled fields — the Smart Fill modal opens automatically.' },
            { icon: 'portal', label: 'Direct Portal Login', text: 'The Client Portal and Residents\' Portal login pages now sign you in directly using the email and password fields on the page — no extra modal popup. Enter your credentials and go straight to your portal.' },
        ],
    },
    {
        id: 'v1.13.0',
        version: '1.13.0',
        date: '2026-05-28',
        title: 'Brand Consistency & DraftPro Description Refresh',
        description: 'We unified the brand across every surface — the landing page, portal headers, and app footer now use identical logo sizing, typography, and product badge colours. The DraftPro feature description now accurately reflects its placeholder safety guardrails.',
        features: [
            { icon: 'theme', label: 'Unified Brand Header', text: 'Portal login pages now display the Vega / Atrium brand in the same size and position as the main landing page header. Logo, text sizing, and product badge colours are pixel-consistent across all surfaces.' },
            { icon: 'pen', label: 'DraftPro Description Update', text: 'The landing page now describes DraftPro\'s placeholder guardrails instead of the old "what you see is what you print" phrasing. The new copy highlights the safety feature: printing is blocked until all blanks are filled.' },
            { icon: 'bolt', label: 'Selection Colour Fix', text: 'Fixed the dark selection highlight in DraftPro that was causing text selection to appear as a dark rectangle. The editor now uses a standard light-blue selection colour that matches the always-white page background.' },
        ],
    },
    {
        id: 'v1.12.0',
        version: '1.12.0',
        date: '2026-04-03',
        title: 'Enterprise Architecture & Universal Ingestion',
        description: 'PracticePro has completed its enterprise architecture audit, separating our platform administration into a secure secondary app. We have also unified our AI document pipeline.',
        features: [
            { icon: 'shield', label: 'Domain Separation', text: 'Firm and User data are now architecturally distinct from platform administration. We\'ve fully separated the Indexing Dashboard for maximum security and reduced main-app bundle size.' },
            { icon: 'document', label: 'Universal Document Ingestion', text: 'The new ingestion engine now parses raw PDFs, Word documents, and image frames directly. Our AI autonomously categorizes and extracts judgments, statutes, and rules.' },
            { icon: 'theme', label: 'Brand & UX Consistency', text: 'We\'ve instituted pixel-perfect brand alignment across all surfaces, bringing polished SVG icons, unified dark-mode logic, and a single source of truth for the PracticePro design system.' },
        ],
    },
    {
        id: 'v1.11.0',
        version: '1.11.0',
        date: '2026-03-31',
        title: 'Legal Intelligence Engine & Unified Backend',
        description: 'PracticePro now features a production-grade Procedural Intelligence engine. We have unified our architecture to bring court rules, statutes, and case law directly into your firm\'s database for fast, bandwidth-efficient research.',
        features: [
            { icon: 'shield', label: 'Unified Legal Repository', text: 'All legal modules (Lagos HC Rules, FHC Rules, NWLR) are now hosted natively in your firm\'s Convex environment. Reduced cross-service latency and significantly lower data bandwidth usage.' },
            { icon: 'brain', label: 'Procedural Awareness', text: 'ALOA is now aware of specific Nigerian court rules. It can provide step-by-step guidance for originating processes, motions, and enforcement based on verified legal modules.' },
            { icon: 'search', label: 'Usage Analytics & Tracking', text: 'Firm administrators can now track module usage and AI token consumption via the new Legal Intelligence tab in the ppIndex dashboard.' },
        ],
    },
    {
        id: 'v1.10.0',
        version: '1.10.0',
        date: '2026-03-24',
        title: 'ALOA: Your Administrative Assistant',
        description: 'ALOA is stepping out of the library and into the office. It now understands your entire firm\'s schedule and can assist with team availability, tasks, and scheduling.',
        features: [
            { icon: 'calendar', label: 'Top-Level Scheduling Intelligence', text: 'ALOA now has a 14-day chronological radar. Ask "Who is free next week?" and it will cross-reference your team\'s calendar and provide availability insights.' },
            { icon: 'bolt', label: 'Instant Task Delegation', text: 'Ask ALOA to schedule a meeting with a client or delegate a task to a team member based on their schedule, and it will immediately prep the required workflow forms for you.' },
            { icon: 'brain', label: 'Contextual Matter Awareness', text: 'When you talk to ALOA while viewing a Matter Dashboard, it automatically pulls in all relevant pending tasks, events, and documents to give you hyper-specific insights without you having to ask.' },
        ],
    },
    {
        id: 'v1.9.0',
        version: '1.9.0',
        date: '2026-03-16',
        title: 'Unified Note Taker & ALOA UI',
        description: 'ALOA and the Note Taker are now seamlessly synced. Experience a smooth transition between legal research and memo drafting, tailored for premium mobile use.',
        features: [
            { icon: 'bolt', label: 'Zero-Jank Switching', text: 'Switching to Quick Note mode no longer causes layout jumps. The entire interface stays locked and steady.' },
            { icon: 'bolt', label: 'Mobile-First Controls', text: 'Redesigned header and footer spacing ensures buttons are optimally sized and placed for both thumb navigation on mobile and precision on desktop.' },
            { icon: 'brain', label: 'Enhanced Voice Engine', text: 'Live transcription feedback and voice activity visualization are now integrated directly into the unified editor, with improved secure-context handling.' },
        ],
    },
    {
        id: 'v1.8.0',
        version: '1.8.0',
        date: '2026-03-15',
        title: 'Premium Brand-Matched Themes',
        description: 'Take full control of your workspace environment with our new custom-designed display themes. Perfect for late-night drafting and mobile battery saving.',
        features: [
            { icon: 'theme', label: 'Dark Mode Evolved', text: 'Introducing OLED Black and Midnight Royal – deeply-contrasted experiences that pair gorgeously with your firm colors, alongside a fun Neon Cyber mode.' },
            { icon: 'theme', label: 'Light Mode Evolved', text: 'Working in bright spaces? Try our new Solarized Soft and City Lights themes, easing eye-strain for long legal reading sessions.' },
            { icon: 'bolt', label: 'Polished Navigation', text: 'Smoothed out workspace selection interactions and ensured typography scaling responds flawlessly across the UI.' },
        ],
    },
    {
        id: 'v1.7.0',
        version: '1.7.0',
        date: '2026-03-15',
        title: 'Matter Review Reminders, Brief & Document Overhaul',
        description: 'Matter cards now carry inline review reminder controls, the Brief page has been redesigned for clarity, and the document repository more intuitively links files to court processes.',
        features: [
            { icon: 'calendar', label: 'Review Reminders on Matter Cards', text: 'Set, view, and dismiss review reminders directly from a matter card. The control is hidden until you hover, and disappears once you mark it done.' },
            { icon: 'document', label: 'Brief Page Redesigned', text: 'The Brief view is now cleaner and less cluttered. Filed processes and the document repository are laid out so you can clearly associate documents to specific court steps.' },
            { icon: 'bolt', label: 'Smart Matter Ingestion Fixed', text: 'The migration wizard no longer hangs on contact creation or matter ID referencing. Begin Migration now completes reliably end-to-end.' },
            { icon: 'brain', label: 'Research Notes Refined', text: 'Research Notes is the default tab. The toggle no longer displays a redundant label beneath the Research header — navigation is now consistent with Case Law behaviour.' },
        ],
    },
    {
        id: 'v1.6.0',
        version: '1.6.0',
        date: '2026-03-04',
        title: 'Deep Intelligence & Temporal Awareness',
        description: 'ALOA is now significantly smarter. It can read full documents via ALDIA and understands exactly what date it is today to help with your schedule.',
        features: [
            { icon: 'document', label: 'ALDIA Integration', text: 'ALOA can now call the ALDIA agent tool to provide deep semantic summaries and risk analysis of your documents.' },
            { icon: 'calendar', label: 'Time Awareness', text: 'Fixed chronological context: ALOA now knows the current date and time to correctly identify upcoming matters.' },
            { icon: 'brain', label: 'Zero-Friction Brain', text: 'Memory indexing now runs silently in the background using your own Gemini key from Settings.' },
        ],
    },
    {
        id: 'v1.5.0',
        version: '1.5.0',
        date: '2026-03-04',
        title: 'ARIA Brain — Semantic Memory',
        description: 'ARIA now has long-term memory. It searches your firm\'s documents and notes semantically, giving answers grounded in your real case files.',
        features: [
            { icon: 'brain', label: 'AI Brain', text: 'Vector-powered semantic memory. ARIA retrieves only the most relevant context.' },
            { icon: 'search', label: 'Smart Search', text: 'Firm data is indexed automatically. Ask ARIA anything about your documents.' },
            { icon: 'shield', label: 'Firm Isolated', text: 'All memories are strictly isolated per firm. Zero cross-tenant data exposure.' },
        ],
    },
];

export interface ChangelogFeature {
    icon: keyof typeof FEATURE_ICONS;
    label: string;
    text: string;
    /**
     * Optional product filter — if set, this feature bullet only renders for
     * the specified product. Use 'vega' for Vega-only features (e.g. court
     * date reminders, retainer automation) and 'atrium' for Atrium-only
     * features (e.g. VMS add-on). Omit for product-neutral features.
     *
     * Historical accuracy: past changelog entries that described Vega-only
     * features at release time should be tagged 'vega' so Atrium users don't
     * see misleading product references in their What's New popup.
     */
    productScope?: 'vega' | 'atrium';
}
export interface ChangelogEntry {
    id: string;
    version: string;
    date: string;
    title: string;
    description: string;
    features: ChangelogFeature[];
}

// ─── PERSISTENCE ─────────────────────────────────────────────────────────────
const STORAGE_KEY = 'practicepro_last_seen_version';
const getUnseenUpdate = (): ChangelogEntry | null => {
    const lastSeen = localStorage.getItem(STORAGE_KEY);
    const latest = CHANGELOG[0];
    if (!latest || lastSeen === latest.id) return null;
    return latest;
};
const markSeen = (id: string) => localStorage.setItem(STORAGE_KEY, id);

// ─── STYLES ──────────────────────────────────────────────────────────────────
const S = {
    backdrop: {
        position: 'fixed' as const, inset: 0, zIndex: Z_TIERS.refreshBanner,
        background: 'rgba(0,0,0,0.55)',
        backdropFilter: 'blur(6px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        animation: 'pp-whats-new-in 0.25s ease',
    },
    card: {
        background: 'linear-gradient(145deg, rgba(15,15,30,0.95) 0%, rgba(20,22,40,0.95) 100%)',
        border: '1px solid rgba(99,102,241,0.25)',
        borderRadius: '22px',
        padding: '1.5rem',
        maxWidth: '520px',
        width: 'calc(100% - 2rem)',
        maxHeight: '85vh',
        display: 'flex',
        flexDirection: 'column' as const,
        color: '#e2e8f0',
        boxShadow: '0 32px 64px -12px rgba(0,0,0,0.9), 0 0 0 1px rgba(99,102,241,0.1), inset 0 1px 0 rgba(255,255,255,0.05)',
        position: 'relative' as const,
        overflow: 'hidden',
    },
    glow: {
        position: 'absolute' as const, top: '-80px', right: '-80px',
        width: '240px', height: '240px', borderRadius: '50%',
        background: 'radial-gradient(circle, rgba(99,102,241,0.18), transparent 70%)',
        pointerEvents: 'none' as const,
    },
    badge: {
        display: 'inline-flex', alignItems: 'center', gap: '6px',
        padding: '3px 10px 3px 8px',
        background: 'rgba(99,102,241,0.15)',
        border: '1px solid rgba(99,102,241,0.35)',
        borderRadius: '99px',
        fontSize: '10px', fontWeight: 700, color: '#a5b4fc',
        letterSpacing: '0.08em', marginBottom: '0.85rem', textTransform: 'uppercase' as const,
    },
    badgeDot: {
        width: '5px', height: '5px', borderRadius: '50%',
        background: '#818cf8', boxShadow: '0 0 4px #818cf8',
    },
    title: {
        fontSize: '1.35rem', fontWeight: 700, color: '#f1f5f9',
        marginBottom: '0.4rem', lineHeight: 1.25,
    },
    desc: {
        fontSize: '0.8rem', color: '#94a3b8', marginBottom: '1rem', lineHeight: 1.5,
    },
    featureList: {
        listStyle: 'none', padding: 0, margin: '0 0 1.5rem 0',
        display: 'flex', flexDirection: 'column' as const, gap: '0.6rem',
        flex: 1, overflowY: 'auto' as const, paddingRight: '4px', marginRight: '-4px',
    },
    featureItem: {
        display: 'flex', alignItems: 'flex-start', gap: '0.75rem',
        padding: '0.65rem 0.75rem',
        background: 'rgba(255,255,255,0.03)',
        borderRadius: '12px',
        border: '1px solid rgba(255,255,255,0.06)',
    },
    featureLabel: {
        fontWeight: 600, fontSize: '0.78rem', color: '#c4b5fd',
        display: 'block', marginBottom: '2px',
    },
    featureText: {
        display: 'block', fontSize: '0.78rem', color: '#94a3b8', lineHeight: 1.5,
    },
    footer: {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem',
    },
    dateText: {
        fontSize: '0.72rem', color: '#475569', letterSpacing: '0.02em',
    },
    button: {
        padding: '0.5rem 1.3rem',
        background: 'linear-gradient(135deg, rgba(99,102,241,0.9), rgba(139,92,246,0.9))',
        border: '1px solid rgba(139,92,246,0.4)',
        borderRadius: '99px',
        color: '#fff', fontWeight: 600, fontSize: '0.82rem', cursor: 'pointer',
        letterSpacing: '0.02em',
        boxShadow: '0 4px 15px rgba(99,102,241,0.35)',
        backdropFilter: 'blur(4px)',
        transition: 'opacity 0.15s, transform 0.15s',
    },
};

// Inject animation keyframe once
if (typeof document !== 'undefined' && !document.getElementById('pp-whats-new-styles')) {
    const style = document.createElement('style');
    style.id = 'pp-whats-new-styles';
    style.textContent = `
    @keyframes pp-whats-new-in {
      from { opacity: 0; }
      to   { opacity: 1; }
    }
  `;
    document.head.appendChild(style);
}

// ─── MODAL COMPONENT ─────────────────────────────────────────────────────────
const WhatsNewModal: React.FC<{ entry: ChangelogEntry; onClose: () => void; isProperty: boolean }> = ({ entry, onClose, isProperty }) => {
    // Filter features by product scope. A feature with no productScope shows
    // for both products. A feature tagged 'vega' only shows for Vega users;
    // 'atrium' only for Atrium users. This prevents Atrium users from seeing
    // "Vega Pro firms get..." in their What's New popup, and vice versa.
    const visibleFeatures = entry.features.filter(f => {
        if (!f.productScope) return true;
        return f.productScope === (isProperty ? 'atrium' : 'vega');
    });

    return (
    <div style={S.backdrop} onClick={onClose}>
        <div style={S.card} onClick={(e) => e.stopPropagation()}>
            <div style={S.glow} />
            <div style={S.badge}>
                <div style={S.badgeDot} />
                What's New &nbsp;·&nbsp; v{entry.version}
            </div>
            <div style={S.title}>{entry.title}</div>
            <div style={S.desc}>{entry.description}</div>
            <div style={{ flex: 1, overflowY: 'auto', paddingRight: '4px', marginRight: '-4px' }} className="custom-scrollbar">
                <ul style={S.featureList}>
                    {visibleFeatures.map((f) => {
                        const Icon = FEATURE_ICONS[f.icon];
                        return (
                            <li key={f.label} style={S.featureItem}>
                                {Icon && <Icon />}
                                <div>
                                    <span style={S.featureLabel}>{f.label}</span>
                                    <span style={S.featureText}>{f.text}</span>
                                </div>
                            </li>
                        );
                    })}
                </ul>
            </div>
            <div style={S.footer}>
                <span style={S.dateText}>
                    {new Date(entry.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}
                </span>
                <button
                    style={S.button}
                    onMouseEnter={(e) => { e.currentTarget.style.opacity = '0.85'; e.currentTarget.style.transform = 'scale(0.98)'; }}
                    onMouseLeave={(e) => { e.currentTarget.style.opacity = '1'; e.currentTarget.style.transform = 'scale(1)'; }}
                    onClick={onClose}
                >
                    Got it
                </button>
            </div>
        </div>
    </div>
    );
};

// ─── PUBLIC COMPONENT ─────────────────────────────────────────────────────────
// Instead of forcing a full-screen modal on login, we show a small dismissible
// floater pill at the bottom of the screen. The user can:
//   - Click it → expands into the full WhatsNewModal
//   - Click the X → dismisses it (marks as seen, won't show again)
// This prevents the "overwhelming on login" problem while still informing users.
const WhatsNew: React.FC = () => {
    const isProperty = useIsProperty();
    const [unseenEntry, setUnseenEntry] = useState<ChangelogEntry | null>(null);
    const [showModal, setShowModal] = useState(false);
    const [showFloater, setShowFloater] = useState(false);

    useEffect(() => {
        const t = setTimeout(() => {
            // BRAND-NEW ACCOUNT SUPPRESSION: a user who just finished the
            // onboarding wizard has no context for a changelog — showing
            // "What's New in v1.20" 1.5s after their first login piles a 3rd
            // overlay onto the welcome banner + setup banner + auto-open
            // modal. For accounts younger than 48h we silently mark the
            // current version as seen; the floater will only ever appear
            // for a version released AFTER they joined.
            try {
                const firmCreatedAt = (window as any).__PRACTICEPRO_FIRM_CREATED_AT__ as string | undefined;
                const onboardingCompletedAt = (window as any).__PRACTICEPRO_ONBOARDING_COMPLETED_AT__ as string | undefined;
                const reference = onboardingCompletedAt || firmCreatedAt;
                if (reference && (Date.now() - new Date(reference).getTime()) < 48 * 60 * 60 * 1000) {
                    const latest = CHANGELOG[0];
                    if (latest) markSeen(latest.id);
                    return;
                }
            } catch { /* fall through to normal behavior */ }
            const entry = getUnseenUpdate();
            if (entry) {
                setUnseenEntry(entry);
                setShowFloater(true);
            }
        }, 1500);
        return () => clearTimeout(t);
    }, []);

    const handleOpen = () => {
        setShowModal(true);
        setShowFloater(false);
    };

    const handleDismissFloater = () => {
        if (unseenEntry) markSeen(unseenEntry.id);
        setShowFloater(false);
    };

    const handleCloseModal = () => {
        if (unseenEntry) markSeen(unseenEntry.id);
        setShowModal(false);
    };

    return (
        <>
            {/* Dismissible floater pill — bottom-LEFT to avoid obscuring the
                ALOA/ARIA FAB which lives at bottom-right. whatsNew tier
                (z-2900): below every modal — never covers the document
                preview overlay's thumbnail strip (owner finding
                2026-12-12); it re-emerges once the overlay closes. */}
            {showFloater && unseenEntry && (
                <div
                    className={`fixed bottom-20 md:bottom-6 left-4 ${Z_CLASS.whatsNew} animate-in fade-in slide-in-from-bottom-4 duration-500`}
                >
                    <div className="flex items-center gap-2 bg-gradient-to-r from-indigo-600 to-violet-600 text-white rounded-full shadow-2xl pl-4 pr-2 py-2 border border-indigo-400/30">
                        <button
                            onClick={handleOpen}
                            className="flex items-center gap-2 text-xs font-bold"
                        >
                            <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                            What's New in v{unseenEntry.version}
                        </button>
                        <button
                            onClick={handleDismissFloater}
                            className="p-1 hover:bg-white/20 rounded-full transition-colors flex-shrink-0"
                            aria-label="Dismiss"
                        >
                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                            </svg>
                        </button>
                    </div>
                </div>
            )}

            {/* Full modal — only shown when user clicks the floater */}
            {showModal && unseenEntry && (
                <WhatsNewModal entry={unseenEntry} onClose={handleCloseModal} isProperty={isProperty} />
            )}
        </>
    );
};

export default WhatsNew;
