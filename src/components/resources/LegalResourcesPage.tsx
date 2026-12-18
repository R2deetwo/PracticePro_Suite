import React from 'react';
import { DocumentIcon, ShieldCheckIcon } from '../../constants';
import { ResourcesShell, WhitePaper, Guide, ComplianceDoc, WhatsNewRelease } from './ResourcesShell';

/**
 * LegalResourcesPage — the LEGAL practice's Resources page (owner spec
 * 2026-12-12, Chunk 1).
 *
 * Route: /resources and /vega/resources — reachable from the legal
 * workspace and the Vega public surface. It carries ONLY legal-practice
 * resources, guides, white papers and release updates: zero property
 * management content, and no audience switcher (the shared toggle is
 * retired — Atrium's resources live on their own page at
 * /atrium/resources).
 *
 * The content below is the legal set from the retired shared
 * ResourcesPage (R32/R47 eras), unchanged in substance.
 */
export interface LegalResourcesPageProps {
    onBack: () => void;
    onPrivacyClick: () => void;
    onTermsClick: () => void;
    onCookieClick?: () => void;
    onDPAClick?: () => void;
    /** R47: apply Vega's document identity (favicon + title) while this
     *  page is mounted. Passed on the public routes. */
    applyDocumentIdentity?: boolean;
    onStartTrial?: () => void;
    onContactSales?: () => void;
    onUsageClick?: () => void;
    onPortalTermsClick?: () => void;
}

// ─── LEGAL CONTENT ────────────────────────────────────────────────────────────

const WHITE_PAPERS: WhitePaper[] = [
    {
        id: 'ai-framework',
        tag: 'AI & Ethics',
        tagColor: 'bg-purple-50 text-purple-700 border-purple-200',
        title: 'AI in Nigerian Legal Practice: A Framework for Responsible Adoption',
        summary: 'A practitioner\'s guide to deploying artificial intelligence tools in a law firm setting — covering ISO 42001 principles, data minimization, client confidentiality obligations, and the ethical boundaries that must govern AI use in legal work.',
        readTime: '12 min read',
        content: `
## Introduction

The integration of Artificial Intelligence (AI) into legal practice is no longer a distant prospect — it is a present reality. For Nigerian law firms navigating a rapidly evolving regulatory environment, the question is not whether to adopt AI, but how to do so responsibly, ethically, and in a manner that upholds the fiduciary duties owed to clients.

This white paper provides a structured framework for law firms considering or currently deploying AI tools, drawing on international standards including ISO/IEC 42001:2023 (Artificial Intelligence Management Systems) and the Nigerian Data Protection Act (NDPA) 2023.

## 1. The ISO 42001 Framework

ISO/IEC 42001 is the first international standard specifically designed for AI management systems. Its core principles require organizations to:

- **Establish accountability** — appoint an AI governance lead responsible for oversight of AI tools
- **Assess impact** — conduct AI impact assessments before deploying any system that processes personal or sensitive data
- **Ensure explainability** — maintain the ability to explain AI-generated outputs to clients and courts
- **Monitor performance** — continuously audit AI systems for accuracy, bias, and drift

For law firms, "explainability" is particularly critical. If ALOA® generates a legal research brief, the supervising lawyer must be able to articulate the reasoning independently — AI output is a starting point, not a conclusion.

## 2. Data Minimization in Legal AI

The NDPA 2023 enshrines the principle of data minimization: collect only what is necessary, process it only for stated purposes, and retain it only as long as required. AI tools that process client data must adhere to this principle rigorously.

**Practical implementation:**
- Anonymize client names in AI prompts where possible
- Use AI for structural analysis (clause identification, risk categorization) rather than wholesale data processing
- Ensure AI vendor contracts include Data Processing Agreements (DPAs) that restrict secondary use of your data

## 3. Client Confidentiality and Legal Professional Privilege

Legal Professional Privilege (LPP) protects communications between lawyers and their clients from compelled disclosure. The deployment of third-party AI tools introduces a potential vulnerability: if AI-processed data is stored on vendor servers, that data may fall outside the protective scope of LPP.

Law firms should insist on:
- **Zero-retention clauses** in AI vendor agreements — confirming that data submitted for processing is not stored
- **Jurisdiction-specific data residency** — ensuring client data does not transit through jurisdictions with conflicting legal obligations
- **Explicit informed consent** from clients whose data may be processed by AI tools

## 4. Ethical Boundaries

The Nigerian Bar Association's Rules of Professional Conduct place supervisory obligations on lawyers that cannot be delegated to machines. AI tools may assist with:
- Document review and summarization
- Legal research and precedent identification
- Drafting initial template-based documents

AI tools must not substitute for:
- Legal advice and judgment
- Court filings without review
- Client communication without supervision

## 5. Vega's Approach

Vega implements AI responsibly through:
- **Explicit consent capture** at onboarding — users must acknowledge AI processing before ALOA® is activated
- **Audit logging** of all AI-generated outputs, preserving accountability trails
- **No secondary data use** — client data submitted to ALOA® is processed in context and not used to train models
- **Human-in-the-loop design** — all AI suggestions require explicit lawyer confirmation before any action is taken

## Conclusion

Responsible AI adoption in legal practice requires deliberate governance, not just technical capability. By establishing clear policies, maintaining client trust, and adhering to international standards, Nigerian law firms can harness the efficiency benefits of AI without compromising their professional obligations.
        `,
    },
    {
        id: 'ndpa-primer',
        tag: 'Data Privacy',
        tagColor: 'bg-blue-50 text-blue-700 border-blue-200',
        title: 'Data Privacy for Law Firms: The NDPA 2023 Compliance Primer',
        summary: 'A practical compliance guide tailored specifically for Nigerian law firms. Covers the obligations of data controllers under the NDPA 2023, client data handling best practices, breach notification procedures, and how to document an audit-ready compliance posture.',
        readTime: '15 min read',
        content: `
## Overview

The Nigerian Data Protection Act (NDPA) 2023 marked a watershed moment in Nigeria's data governance landscape, establishing the Nigeria Data Protection Commission (NDPC) as the primary regulatory authority. For law firms — entities that routinely handle significant volumes of sensitive personal data — compliance is not optional.

This primer provides a practical roadmap for law firms to assess and strengthen their NDPA compliance posture.

## 1. Are You a Data Controller?

Under the NDPA, a **Data Controller** is any person or entity that determines the purposes and means of processing personal data. If your firm:

- Maintains client records (names, addresses, identification documents)
- Processes financial information (bank details, payment data)
- Stores biometric data (signatures, photographs)
- Manages employee or staff records

...then your firm is a Data Controller and must register with the NDPC.

**Action required:** Submit a data controller registration via the NDPC portal at ndpc.gov.ng. Failure to register attracts significant penalties.

## 2. Key NDPA Obligations

### 2.1 Lawful Basis for Processing
Every data processing activity must have a defined lawful basis. For law firms, the relevant bases are typically:
- **Contractual necessity** — processing required to perform the legal services contract
- **Legal obligation** — compliance with court orders, regulatory requirements
- **Legitimate interests** — where firm interests do not override client rights

### 2.2 Data Subject Rights
Clients have enforceable rights including:
- **Right of Access** — to request copies of their personal data
- **Right to Rectification** — to correct inaccurate data
- **Right to Erasure** — to request deletion of their data upon engagement conclusion
- **Right to Portability** — to receive their data in a structured, machine-readable format

### 2.3 Retention Limits
The NDPA requires data to be deleted once the purpose for which it was collected has been fulfilled. Law firms should implement a formal retention schedule, for example:
- Active client files: retained for the duration of the matter plus 7 years
- Financial records: 7 years (Companies and Allied Matters Act requirement)
- Marketing records: retained only while consent is valid

## 3. Breach Notification

Under Section 40 of the NDPA, data breaches that are likely to adversely affect the rights and freedoms of data subjects must be reported to the NDPC **within 72 hours** of becoming aware of the breach.

**Breach response procedure:**
1. Identify and contain the breach
2. Assess likely impact on affected data subjects
3. Notify the NDPC within 72 hours
4. Notify affected data subjects "without undue delay" if risk is high
5. Document the breach fully in your internal breach register

## 4. Vendor Management

Data processors (third parties who process data on your behalf) must be governed by a **Data Processing Agreement (DPA)**. For a modern law firm, this includes:

| Vendor | Data Processed | DPA Required? |
|--------|---------------|---------------|
| Cloud storage provider | Client documents | Yes |
| Email service provider | Client correspondence | Yes |
| Practice management software | All firm data | Yes |
| Video conferencing tools | Meeting recordings | Yes |

## 5. PracticePro's Role

PracticePro acts as a **Data Processor** on behalf of your firm (the Data Controller). Our Data Processing Agreement:
- Restricts processing to documented purposes only
- Prohibits sub-processing without written authorization
- Commits to security standards (ISO 27001 alignment)
- Provides breach notification within 24 hours (ahead of the 72-hour NDPC requirement)
- Supports data subject rights requests through automated export tools

## Conclusion

NDPA compliance is an operational discipline, not a one-time project. Law firms that embed data protection into their day-to-day processes — supported by compliant technology — will be best positioned to withstand regulatory scrutiny and maintain client trust.
        `,
    },
    {
        id: 'digital-roadmap',
        tag: 'Legal Tech',
        tagColor: 'bg-atrium-emerald/10 text-emerald-700 border-atrium-emerald/25',
        title: 'The Digital Law Firm: A Transformation Roadmap',
        summary: 'A strategic guide to digitizing a Nigerian law firm — covering the five stages of digital maturity, how to build a business case for technology investment, and a practical implementation framework that minimizes disruption to active practice.',
        readTime: '10 min read',
        content: `
## Introduction

Digital transformation in law is not about replacing lawyers — it is about eliminating the administrative burden that keeps lawyers from doing what only humans can do: exercise judgment, build relationships, and advocate for clients.

This roadmap is designed for managing partners and practice administrators who are evaluating or actively undertaking the digitization of their firm's operations.

## Stage 1: Document Digitization

The starting point for most Nigerian firms is the physical archive. Years of precedents, judgments, client correspondences, and filed documents exist only on paper — inaccessible, ungovernable, and at perpetual risk of loss.

**Key activities:**
- High-resolution scanning of case files with OCR (Optical Character Recognition)
- Naming convention standardization
- Digital file cabinet structure mirroring existing physical organization
- Secure cloud storage with access controls by role and matter

**Success metric:** Active matters accessible digitally, with reduced reliance on paper for day-to-day management.

## Stage 2: Process Standardization

Before adding technology, standardize the processes technology will automate. This stage identifies the workflows that exist implicitly in your firm and makes them explicit.

**Key activities:**
- Map the matter lifecycle from intake to file closure
- Define stage gates and required deliverables at each stage
- Build standard checklists for common matter types
- Define billing trigger points and approval workflows

**Success metric:** Any team member can pick up any matter and know exactly what stage it is at and what is required next.

## Stage 3: Practice Management Platform

With standardized processes, a practice management platform amplifies efficiency rather than creating confusion. At this stage, the firm migrates from ad-hoc tools (WhatsApp, Excel, physical diaries) to a unified system.

**Key features to prioritize:**
- Matters and contacts database
- Task and calendar management with court date integration
- Document management with version control
- Time tracking and invoicing

**Success metric:** Firm administration (diary management, invoicing, file retrieval) requires measurably less time than before.

## Stage 4: AI Augmentation

With data organized and processes structured, AI tools can now deliver meaningful value. At this stage, AI is applied to repetitive, high-volume cognitive tasks.

**Effective AI applications in legal practice:**
- Contract review — identifying non-standard clauses, missing provisions, risk flags
- Legal research — precedent identification, case law summarization
- Document drafting — template-based generation of standard instruments
- Dictation and note-taking — converting attorney voice notes into structured file entries

**What AI cannot replace:**
- Strategic legal advice
- Client relationship management
- Judgment in the face of novel circumstances

**Success metric:** Lawyers can produce more billable output without increasing working hours.

## Stage 5: Data and Intelligence

The final stage extracts business intelligence from the data now flowing through the firm's digital systems. This includes:

- Revenue and profitability analytics by matter type, client, and lawyer
- Utilization rate tracking (billable hours as % of total hours)
- Debtor aging and collections monitoring
- Matter outcome tracking (win rates by court, matter type, lawyer)

**Success metric:** Management decisions are driven by data, not intuition.

## Building the Business Case

The return on technology investment for law firms can be quantified across three dimensions:

**Time savings:** Reducing time spent on administrative tasks can free up significant hours per year for billable work, depending on the firm's existing workflows.

**Error reduction:** Missed deadlines, lost documents, and billing errors each carry direct financial and reputational costs that can be reduced with proper systems.

**Growth capacity:** Digitized, automated firms can scale more easily without proportional increases in headcount, allowing smaller firms to operate more efficiently.

## Conclusion

The digital transformation of a law firm is a journey measured in years, not months. The firms that begin now — methodically, stage by stage — are better positioned to build competitive advantages over those who delay. Vega is designed to support firms at every stage of this journey.
        `,
    },
];

const COMPLIANCE_DOCS: ComplianceDoc[] = [
    {
        icon: <ShieldCheckIcon className="w-6 h-6 text-indigo-600" />,
        title: 'ISO 27001 Alignment Statement',
        description: 'The Vega platform is built against the ISO 27001:2022 information security framework. This document outlines our security controls across access management, incident response, encryption, and audit logging.',
        badge: 'Platform',
        badgeColor: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    },
    {
        icon: <DocumentIcon className="w-6 h-6 text-blue-600" />,
        title: 'NDPA 2023 Data Processing Statement',
        description: 'Our formal statement of data processing activities, lawful bases, retention schedules, and data subject rights procedures as required by the Nigeria Data Protection Act 2023.',
        badge: 'Platform',
        badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    },
];

const GUIDES: Guide[] = [
    {
        id: 'getting-started',
        title: 'Getting Started with Vega',
        description: 'Set up your firm workspace, invite team members, and create your first matter in a few simple steps.',
        tag: 'Beginner',
        readTime: '4 min read',
        content: `
## Welcome to Vega

This guide will walk you through setting up your firm's workspace in a few simple steps. By the end of this guide, you will be ready to manage matters, track time, and collaborate efficiently.

### 1. Configure Your Firm Profile
Your firm profile appears on invoices, reports, and client portal communications.
- Go to **Settings** > **Firm Settings**
- Upload your firm's letterhead logo
- Enter your registered firm name and physical address
- Set your primary jurisdiction (this influences ALOA's contextual awareness)

### 2. Invite Your Team
Invite your partners, associates, and support staff.
- Navigate to **Settings** > **Team Members**
- Click **Invite Member**
- Enter their email address and assign an appropriate role
- We recommend starting with a small pilot group before rolling out to the entire firm.

### 3. Creating Your First Matter
A "Matter" is the central hub for any case or transaction.
- From the Dashboard, click **New Matter**
- Assign a clear title (e.g., "Adeola v. Apex Corporation")
- Add the client
- For dispute matters, enter the Suit Number and Opposing Counsel if known.

**Pro-tip:** Use the Matter Tags feature to categorize cases by practice area (e.g., *Litigation*, *Real Estate*, *Corporate*).
        `,
    },
    {
        id: 'aloa-best-practices',
        title: 'ALOA® AI Copilot — Best Practices',
        description: 'How to prompt ALOA effectively, interpret its outputs, and maintain professional responsibility when using AI assistance.',
        tag: 'AI',
        readTime: '6 min read',
        content: `
## Working with ALOA®

ALOA is your dedicated Legal AI Copilot, designed for legal reasoning tasks. Getting the best results from ALOA requires effective prompting.

### Principles of Good Prompting
The way you ask a question determines the quality of the answer. Use the "Context + Task + Format" framework:

- **Context:** Provide the background. *"We act for a landlord in a recovery-of-premises proceeding in Lagos — the commercial tenant has not paid rent for 6 months."* (Replace "Lagos" with the state where the property is located — ALOA applies the tenancy and recovery-of-premises law of that state.)
- **Task:** State exactly what you need. *"Draft a 7-day statutory notice of owner's intention to recover premises."*
- **Format:** Specify how you want it delivered. *"Format this as a formal legal letter with placeholders for names."*

### What ALOA Does Best
- **Document Summarization:** Upload a 50-page judgment or contract and ask for key findings, obligations, or risks.
- **First Drafts:** Generate routine correspondence, NDAs, and standard motions.
- **Clause Analysis:** Compare multiple variations of an indemnity clause to find the most favorable one.

### Professional Responsibility
ALOA is an assistant, not a lawyer.
- **Always Verify:** AI can hallucinate citations. If ALOA cites a case (e.g., *Savannah Bank v. Ajilo*), verify it yourself.
- **Protect Client Confidentiality:** While Vega keeps your data isolated, you should still avoid entering unnecessary sensitive client information into conversational prompts if it isn't required for the task.
        `,
    },
    {
        id: 'billing-setup',
        title: 'Billing & Invoicing Setup Guide',
        description: 'Configure your billing rates, connect your bank account, and generate your first NDPA-compliant invoice.',
        tag: 'Finance',
        readTime: '5 min read',
        content: `
## Setting Up Financial Workflows

Vega includes robust timekeeping and invoicing tools tailored to Nigerian billing practices.

### 1. Setting Hourly Rates
You can set default rates per role and override them per member or per matter.
- Go to **Settings** > **Billing & Financials**
- Set the default rates for Partners, Senior Associates, and Associates.
- These rates will auto-populate when time entries are logged.

### 2. Time Tracking
Time entries are the foundation of your billing.
- Log time manually directly within a Matter's "Time & Expenses" tab.
- Every entry needs a clear narrative description (e.g., *"Review of opposing counsel's statement of claim"*).

### 3. Generating Invoices
When it's time to bill a client:
1. Navigate to the Matter and open the **Billing** tab.
2. Click **Generate Invoice**.
3. Select the unbilled time entries and expenses you wish to include.
4. Apply any discounts or fixed fees.
5. Vega can record invoice tax amounts only when a rate is explicitly configured. Existing invoice tax values are historical records, not confirmation of current statutory treatment. Review the applicable source, effective date and transaction classification in Operations → Financials → Tax & Compliance before relying on any amount.
        `,
    },
    {
        id: 'team-permissions',
        title: 'Team Permissions & Role Management',
        description: 'Understanding the role hierarchy, setting matter-level access controls, and managing associate visibility.',
        tag: 'Admin',
        readTime: '3 min read',
        content: `
## Role-Based Access Control (RBAC)

Vega uses a strict permission hierarchy to ensure sensitive client information is only accessible to authorized personnel.

### The Role Hierarchy
There are three fundamental tiers of access in Vega:

| Role Level | Visibility | Best For |
|------------|------------|----------|
| **Workspace Admin** | Full access to all Firm Settings, Billing data, and all Matters across the firm. | Managing Partners, IT Admins |
| **Partner** | Can view and edit all Matters, but cannot alter core Firm Settings. | Partners, Senior Associates |
| **Associate** | Can only view Matters they are explicitly assigned to. Restricted from deleting files. | Associates, Paralegals, Support Staff |

### Confidential Matters
Not all matters should be visible to everyone, even among Partners.
When creating a matter, you can toggle its visibility to **"Private"**. Private matters are only visible to the creator and explicitly invited team members.

### Ethical Walls
In scenarios requiring an ethical wall (e.g., a conflict of interest waiver), you can use the exclusionary permissions available on the Matter's settings page to explicitly block specific users from searching or accessing the matter, superseding their global role permissions.
        `,
    },
];

// What's New — the LEGAL surface's releases only (audience: vega +
// komplete-suite items that touch the legal workspace). The Atrium and
// cross-product filter buttons are retired with the shared page.
const WHATS_NEW: WhatsNewRelease[] = [
    {
        version: 'v2.5.0',
        date: 'December 2026',
        title: 'Quiet Winter Release: Landing Pages & Brand Separation',
        audience: ['vega'],
        category: 'improvement',
        items: [
            { label: 'Vega Landing, Recomposed', body: 'The /vega page received the composition pass — the suite hub, the Vox band and the trust band were retuned for visual hierarchy, one idea per band, and honest product UI throughout.' },
            { label: 'Resources, On Their Own Page', body: 'Vega\'s resources now live on their own URL (this page) — legal-practice content only: guides, white papers, compliance and release notes, with no shared surface and no toggles.' },
            { label: 'Product-Scoped Assistant', body: 'ALOA is Vega\'s assistant voice on the web surface — scoped to the legal product.' },
        ],
    },
    {
        version: 'v2.4.0',
        date: 'August 2026',
        title: 'AI Capabilities + Pricing Overhaul + ICM Migration',
        audience: ['vega', 'komplete'],
        category: 'feature',
        items: [
            { label: 'Product-Specific AI Section', body: 'AI Capabilities now shows ALOA (legal drafting, PII Shield, firm-grade security) for Vega — no more generic copy.', badge: 'Both' },
            { label: 'Core Naming Collision Fixed', body: 'Vega "Core" renamed to "Free". No more confusion between free and paid tiers.' },
            { label: '30-Day Money-Back Guarantee', body: 'All annual plans now include a 30-day money-back guarantee. Displayed on pricing section.' },
            { label: 'ICM Migration', body: 'All 5 primary AI prompts now sourced from markdown files via Vite ?raw imports. Editable without code deploys.' },
        ],
    },
    {
        version: 'v2.3.0',
        date: 'August 2026',
        title: 'Landing Page Redesign + Mobile Nav + New Sections',
        audience: ['vega', 'komplete'],
        category: 'feature',
        items: [
            { label: 'Mobile Hamburger Menu', body: 'Full-screen overlay menu for mobile users (was missing entirely). Products, Features, Pricing, How It Works, Resources, Contact, Log In, Start Free Trial.' },
            { label: 'Mobile Sticky CTA Bar', body: 'Fixed bottom bar with "Talk to Sales" + "Start Free Trial" buttons on mobile.' },
            { label: 'AI Capabilities Section', body: 'Dark section with 3 columns: AI Copilot, PII Shield, Workspace Isolation.' },
            { label: 'JSON-LD Structured Data', body: 'SoftwareApplication + FAQPage schema added to index.html for SEO.' },
            { label: 'Skip-to-Content Link', body: 'Accessibility: skip-to-content link + id="main-content" on main element.' },
        ],
    },
    {
        version: 'v2.2.0',
        date: 'August 2026',
        title: 'Security Hardening + Idempotency + Soft Delete',
        audience: ['vega', 'komplete'],
        category: 'security',
        items: [
            { label: 'Impersonation Token Fix', body: 'Replaced unsigned ?impersonate=email URL param with server-verified, short-lived, single-use tokens. Founder-only creation via createImpersonationToken mutation.' },
            { label: 'API Key Security', body: 'Gemini API key no longer stored in localStorage. Held in-memory only, cleared on logout.' },
            { label: 'Push Notification Auth', body: 'markNotificationRead + markAllNotificationsRead now verify caller ownership before patching.' },
            { label: 'Portal Auth Hardening', body: '4 critical portals.ts mutations now require requireFirmUser + cross-firm ownership verification.' },
            { label: 'Idempotency Keys', body: '5 critical tables (tasks, payment_proofs, termsAcceptance, subscriptionRequests, subscriptionAddons) now support idempotencyKey dedup.' },
        ],
    },
    {
        version: 'v2.1.0',
        date: 'August 2026',
        title: 'Proactive Intelligence Engine + Conversation Memory',
        audience: ['vega', 'komplete'],
        category: 'feature',
        items: [
            { label: 'AI Morning Briefing', body: 'Daily AI-generated briefing per firm: stalled matters, upcoming deadlines, revenue at risk, recent anomalies. Delivered as an AI assistant chat message at 6:15 AM UTC.' },
            { label: 'Deadline Scanner', body: 'Scans tasks, events, and service charges for overdue/upcoming deadlines every 6 hours. Creates proactive_insights records.' },
            { label: 'Cross-Session Memory', body: 'AI conversations are summarized nightly and injected into new sessions for continuity.' },
        ],
    },
    {
        version: 'v2.0.0',
        date: 'July 2026',
        title: 'Court Date Reminders + Paystack-Ready Billing',
        audience: ['vega'],
        category: 'feature',
        items: [
            { label: 'Court Date Reminders', body: 'Automated WhatsApp reminders sent 7, 3, and 1 day(s) before each scheduled hearing to assigned lawyers.', badge: 'Growth+' },
            { label: 'Paystack-Ready Billing', body: 'Payment provider abstraction layer built and code-reviewed. Dormant until activated.' },
            { label: 'Monthly WhatsApp Quota Reset', body: 'Fixed bug where monthly message limits were effectively lifetime caps.' },
            { label: 'Trust Model Fix', body: 'Clients can no longer auto-mark invoices as "Paid" from the portal.' },
        ],
    },
    {
        version: 'v1.8.0',
        date: 'July 2026',
        title: 'Automated Retainer Billing + Billing Monitor',
        audience: ['vega'],
        category: 'feature',
        items: [
            { label: 'Retainer Billing Engine', body: 'Weekly/Monthly/Quarterly/Bi-Annually/Annually billing frequency. Auto-stages draft invoices via cron.' },
            { label: 'Billing Monitor Dashboard', body: 'KPI cards (Staged/Queued/Sent/Failed), filter tabs, lawyer override controls (Approve & Send, Pause, Skip, Retry).' },
            { label: 'Premium Gating', body: 'Defense-in-depth: client-side useFeatures + server-side isFirmPremiumRetainerEligible.' },
        ],
    },
    {
        version: 'v1.5.0',
        date: 'Earlier 2026',
        title: 'PracticePro Systems Limited + Product Foundation',
        audience: ['vega', 'komplete'],
        category: 'feature',
        items: [
            { label: 'Parent Company', body: 'Renamed to PracticePro Systems Limited.' },
            { label: 'Product-Aware Architecture', body: 'Product-aware surfaces across documents, contacts, compose, messages, calendar, and portal settings — the workspace adapts to the product you run.' },
            { label: 'DraftPro Editor', body: 'A4 pagination, Nigerian legal fonts, placeholder guardrails, print-to-PDF.' },
            { label: 'ALOA AI Copilot', body: 'Legal intelligence for matter research, case summaries, and precedent analysis.' },
            { label: 'NDPA 2023 Compliance', body: 'Privacy Policy, Data Processing Agreement, Cookie Policy, and DPO appointment.' },
        ],
    },
];

// ─── THE PAGE ────────────────────────────────────────────────────────────────

const LegalResourcesPage: React.FC<LegalResourcesPageProps> = ({
    onBack, onPrivacyClick, onTermsClick, onCookieClick, onDPAClick,
    applyDocumentIdentity, onStartTrial, onContactSales, onUsageClick, onPortalTermsClick,
}) => (
    <ResourcesShell
        product="vega"
        onBack={onBack}
        onPrivacyClick={onPrivacyClick}
        onTermsClick={onTermsClick}
        onCookieClick={onCookieClick}
        onDPAClick={onDPAClick}
        applyDocumentIdentity={applyDocumentIdentity}
        onStartTrial={onStartTrial}
        onContactSales={onContactSales}
        onUsageClick={onUsageClick}
        onPortalTermsClick={onPortalTermsClick}
        papers={WHITE_PAPERS}
        guides={GUIDES}
        complianceDocs={COMPLIANCE_DOCS}
        whatsNew={WHATS_NEW}
        heroIntro="Research papers, compliance documentation, and product guides to help your firm get the most from Vega — and stay ahead of regulatory requirements."
        papersBlurb="Original research on legal technology, compliance, and practice management"
        guidesBlurb="Step-by-step guides for getting the most from Vega"
        securityBlurb="Our formal compliance posture and security documentation"
        trialLine="Start Vega free — no credit card required. Growth plans include a 30-day trial."
    />
);

export default LegalResourcesPage;
