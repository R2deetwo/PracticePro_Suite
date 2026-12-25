import React from 'react';
import { DocumentIcon, ShieldCheckIcon } from '../../constants';
import { ResourcesShell, WhitePaper, Guide, ComplianceDoc, WhatsNewRelease } from './ResourcesShell';

/**
 * AtriumResourcesPage — the ATRIUM (property management) Resources page
 * (owner spec 2026-12-12, Chunk 1).
 *
 * Route: /atrium/resources — reachable from the Atrium workspace and the
 * Atrium public surface. It carries ONLY property-management resources,
 * guides, white papers and release updates: zero legal-practice content,
 * and no audience switcher (the shared toggle is retired — Vega's legal
 * resources live on their own page at /vega/resources).
 *
 * Chunk 1b of the same spec upgrades the content: the shallow
 * "Advanced Unit Management" hover-menu blurb is retired and replaced
 * with the three authoritative workflows Nigerian landlords, estate
 * surveyors and facility managers actually run — multi-unit rent &
 * service charge reconciliation, lease renewal & arrears recovery, and
 * tenancy ledger governance — plus a service-charge governance white
 * paper, and the current What's New releases.
 */
export interface AtriumResourcesPageProps {
    onBack: () => void;
    onPrivacyClick: () => void;
    onTermsClick: () => void;
    onCookieClick?: () => void;
    onDPAClick?: () => void;
    /** R47: apply Atrium's document identity (favicon + title) while this
     *  page is mounted. Passed on the public routes. */
    applyDocumentIdentity?: boolean;
    onStartTrial?: () => void;
    onContactSales?: () => void;
    onUsageClick?: () => void;
    onPortalTermsClick?: () => void;
}

// ─── ATRIUM CONTENT (Chunk 1b — substantive, Nigeria-specific) ────────────────

const ATRIUM_WHITE_PAPERS: WhitePaper[] = [
    {
        id: 'proptech-adoption',
        tag: 'PropTech',
        tagColor: 'bg-blue-50 text-blue-700 border-blue-200',
        title: 'Digital Transformation in Nigerian Real Estate Management',
        summary: 'A comprehensive guide on transitioning from manual property management to automated systems. Discusses rent tracking, maintenance workflows, tenant communication, and scaling property portfolios across multiple states in Nigeria.',
        readTime: '10 min read',
        content: `
## Introduction

The real estate management sector in Nigeria is undergoing a much-needed digital transformation. For decades, property managers have relied on fragmented systems—manual ledgers, disconnected Excel spreadsheets, fragmented WhatsApp groups, and paper receipts. While these methods may suffice for a portfolio of three to five properties, they become catastrophic liabilities as portfolios scale.

Today's Nigerian property manager is not just collecting rent; they are managing facility maintenance lifecycles, ensuring regulatory compliance with the tenancy and recovery of premises laws of the state where each property is located (every Nigerian state and the FCT has its own tenancy law), handling complex vendor relationships, and providing transparent financial reporting to absentee landlords or corporate investors.

## 1. The True Cost of Manual Rent Collection

Late payments and reconciliation errors are the silent killers of property management profitability. When rent collection relies on bank transfers followed by WhatsApp messages with screenshots of payment receipts, the reconciliation process becomes a full-time job.

**The Automation Solution:**
By integrating automated payment gateways and automatic invoicing, property managers eliminate the "I sent it" vs "I haven't seen it" debate. Atrium automatically maps incoming payments to specific units, instantly updates the tenant's ledger, generates a digital receipt, and triggers an alert to the property manager. This can significantly reduce reconciliation time compared to manual methods.

## 2. Transforming the Maintenance Lifecycle

Traditional maintenance requests are prone to being lost, delayed, or poorly executed. A tenant complains about a leaking roof, the property manager scribbles it on a notepad, calls a vendor who promises to visit "tomorrow," and the cycle of frustration begins.

**The Unified Workflow:**
A digital system transforms this into a transparent lifecycle:
1. **Submission:** Tenant logs the request via a portal, attaching photos.
2. **Triage:** Manager assesses severity and assigns a verified vendor directly within the system.
3. **Execution:** Vendor updates status; Manager tracks progress.
4. **Resolution & Billing:** Work is completed, tenant signs off, and the cost is automatically logged against the property's operational expenses.

This creates a verifiable audit trail, which is invaluable when providing financial accounts to property owners.

## 3. Financial Transparency for Portfolio Owners

Whether you are managing your own portfolio or acting as an agent for external landlords, transparent financial reporting is non-negotiable. Manual reporting often involves aggregating data from various bank statements at the end of the month—a process ripe for human error.

Atrium OS provides real-time financial dashboards that separate management fees, operational expenses, and net rental yields. By categorizing properties into "Owned" vs "Managed," the system intelligently applies fee structures, ensuring that managers can instantly pull accurate profit and loss statements for any property, at any time.

## Conclusion

The transition to a unified property management system is no longer a luxury; it is a competitive necessity. Adopting Atrium streamlines operations, reduces overhead, and ultimately allows property managers to scale their portfolios confidently without sacrificing service quality.
        `,
    },
    {
        id: 'atrium-tenant-retention',
        tag: 'Strategy',
        tagColor: 'bg-atrium-emerald/10 text-emerald-700 border-atrium-emerald/25',
        title: 'Maximizing Tenant Retention Through Digital Experience',
        summary: 'Explore how providing a seamless, digital-first experience for tenants leads to higher retention rates, lower turnover costs, and improved property yields in competitive urban markets like Lagos and Abuja.',
        readTime: '8 min read',
        content: `
## The Turnover Problem

In high-demand Nigerian real estate markets, tenant turnover is incredibly expensive. Beyond the obvious loss of rental income during vacancy periods, property managers incur costs for unit refurbishment, marketing, agency fees, and the administrative burden of new lease agreements. Retaining a reliable tenant is generally more profitable than finding a new one.

## The Role of Tenant Experience

Modern tenants expect the same level of digital convenience in their housing as they do in banking and e-commerce. A property management firm that relies on cash payments and paper notices is implicitly telling its tenants that it is stuck in the past.

**Key Digital Touchpoints:**

### 1. Frictionless Onboarding
The tenant journey begins at the lease signing. Digital platforms allow for e-signatures, instant deposit logging, and automated welcome packets containing facility rules and emergency contacts. This sets a professional tone from day one.

### 2. Transparent Communication
Nobody likes being kept in the dark, especially regarding their living or working space. When facility issues arise—such as scheduled power generator maintenance or water pump repairs—property managers must communicate proactively. Atrium OS allows managers to blast notifications to all tenants in a specific property instantly, preventing the flood of angry phone calls.

### 3. Self-Serve Issue Resolution
Empowering tenants to log maintenance requests digitally, track their status, and view their payment history without needing to contact the manager reduces friction and builds trust. When tenants feel their issues are documented and addressed systematically, their satisfaction increases dramatically.

## Conclusion

Investing in a digital property management system is not just about making the manager's life easier; it is fundamentally about improving the product offered to the tenant. A superior tenant experience can contribute to higher lease renewal rates and more stable, long-term yields for property owners.
        `,
    },
    {
        id: 'digital-property-agency',
        tag: 'PropTech',
        tagColor: 'bg-atrium-emerald/10 text-emerald-700 border-atrium-emerald/25',
        title: 'The Digital Property Agency: A Transformation Roadmap',
        summary: 'A strategic guide to digitizing a Nigerian property agency — covering the five stages of digital maturity, how to build a business case for technology investment, and a practical implementation framework that minimizes disruption to active operations.',
        readTime: '10 min read',
        content: `
## Introduction

Digital transformation in property management is not about replacing property managers — it is about eliminating the administrative burden that keeps managers from doing what only humans can do: exercise judgment, build relationships, and deliver exceptional tenant experiences.

This roadmap is designed for agency principals and operations managers who are evaluating or actively undertaking the digitization of their property management operations.

## Stage 1: Record Digitization

The starting point for most Nigerian agencies is the physical archive. Years of lease agreements, rent receipts, tenant correspondences, and inspection reports exist only on paper — inaccessible, ungovernable, and at perpetual risk of loss.

**Key activities:**
- High-resolution scanning of lease files with OCR (Optical Character Recognition)
- Naming convention standardization (Property → Unit → Tenant → Document Type)
- Digital file cabinet structure mirroring existing physical organization
- Secure cloud storage with access controls by role and property

**Success metric:** Active properties accessible digitally, with reduced reliance on paper for day-to-day management.

## Stage 2: Process Standardization

Before adding technology, standardize the processes technology will automate. This stage identifies the workflows that exist implicitly in your agency and makes them explicit.

**Key activities:**
- Map the tenant lifecycle from onboarding to move-out
- Define stage gates and required actions at each stage
- Build standard checklists for common property events (lease renewal, maintenance escalation, vacancy processing)
- Define billing trigger points and approval workflows

**Success metric:** Any team member can pick up any property and know exactly what stage each unit is at and what is required next.

## Stage 3: Property Management Platform

With standardized processes, a property management platform amplifies efficiency rather than creating confusion. At this stage, the agency migrates from ad-hoc tools (WhatsApp, Excel, physical ledgers) to a unified system.

**Key features to prioritize:**
- Property and tenant database
- Automated invoicing and rent tracking
- Maintenance request management with vendor assignment
- Financial reporting and owner statements

**Success metric:** Agency administration (rent collection, maintenance tracking, owner reporting) requires measurably less time than before.

## Stage 4: AI Augmentation

With data organized and processes structured, AI tools can now deliver meaningful value. At this stage, AI is applied to repetitive, high-volume tasks.

**Effective AI applications in property management:**
- Lease analysis — identifying non-standard clauses, missing provisions, risk flags
- Rent forecasting — predicting payment patterns and flagging potential defaults early
- Document generation — template-based creation of lease agreements, quit notices, and receipts
- Maintenance categorization — automatically classifying and prioritizing incoming requests

**What AI cannot replace:**
- Strategic property decisions
- Tenant relationship management
- Judgment in the face of complex disputes

**Success metric:** Managers can handle a larger portfolio without increasing working hours.

## Stage 5: Data and Intelligence

The final stage extracts business intelligence from the data now flowing through the agency's digital systems. This includes:

- Revenue and occupancy analytics by property type, location, and unit category
- Rent collection rate tracking (collected vs. expected as % of total)
- Maintenance cost monitoring and vendor performance benchmarking
- Tenant retention and turnover analysis

**Success metric:** Management decisions are driven by data, not intuition.

## Building the Business Case

The return on technology investment for property agencies can be quantified across three dimensions:

**Time savings:** Reducing time spent on administrative tasks can free up significant hours per week for portfolio growth and tenant engagement, depending on the agency's existing workflows.

**Error reduction:** Missed rent payments, lost documents, and reconciliation errors each carry direct financial and reputational costs that can be reduced with proper systems.

**Growth capacity:** Digitized, automated agencies can scale more easily without proportional increases in headcount, allowing smaller agencies to manage larger portfolios efficiently.

## Conclusion

The digital transformation of a property agency is a journey measured in years, not months. The agencies that begin now — methodically, stage by stage — are better positioned to build competitive advantages over those who delay. Atrium is designed to support agencies at every stage of this journey.
        `,
    },
    {
        id: 'service-charge-governance',
        tag: 'Governance',
        tagColor: 'bg-amber-50 text-amber-700 border-amber-200',
        title: 'Service Charge Governance for Nigerian Multi-Tenant Estates',
        summary: 'The authoritative paper on running service charge in Nigerian residential and commercial estates: what makes it recoverable, how to budget and reconcile it honestly, how surplus and deficit are treated, and the records an estate manager must be able to produce when landlords, residents or their counsel ask.',
        readTime: '14 min read',
        content: `
## Introduction

Service charge is the most litigated and least understood line in Nigerian property management. It pays for the diesel in the generator, the security detail at the gate, the cleaning of common areas, and the estate's insurance — and it is also the line residents most often dispute, because in many estates nobody can produce a budget, a statement of account, or an audit trail for it.

This paper sets out the governance standard Atrium was built around: a service charge that is agreed in advance, spent against a budget, reconciled at year end, and evidenced by records a court or a landlord's counsel can inspect.

## 1. Recoverability Starts in the Tenancy Agreement

No Nigerian statute obliges a tenant to pay service charge. It is recoverable **only where the tenancy agreement provides for it** — a covenant to pay "a fair and proportionate part of the landlord's service charge costs," or words to that effect, tied to a defined schedule of services.

Three drafting failures recur in Nigerian agreements:

- **No definition of the services covered.** A clause that says "tenant shall pay service charge as determined by the landlord from time to time" invites a dispute at every demand, because nothing limits what the landlord may load into it.
- **No mechanism for the amount.** Best practice is a stated annual estimate (the "service charge contribution"), a cap on increases, and a reconciliation covenant — surplus credited or carried forward, deficit called in or recovered as rent arrears.
- **Charges smuggled into rent.** Where a single figure is called "rent inclusive of service charge," the landlord has usually made the service element contractually irrecoverable as a separate debt. State tenancy and recovery-of-premises laws govern rent defaults and possession; they do not rescue an undefined service charge.

## 2. The Budget Is the Governance Instrument

A defensible service charge cycle runs on an approved budget:

1. **Draft budget before the service year begins** — each line priced (generator diesel, security, cleaning, waste, insurance, sinking fund for cyclical replacement, estate management fee).
2. **Approval** — by the landlord for a single-owner estate; by the management company and, where one exists in practice, in consultation with the residents' association for multi-let estates. What matters is that the amount demanded later traces to an approved budget, not to a manager's discretion.
3. **Contributions demanded** on the agreed frequency (monthly, quarterly or annually), each demand referencing the budget line it funds.
4. **Variations** only through a documented variation process — a supplemental budget approved the same way the principal was.

The sinking fund deserves its own line: estates that do not provision for cyclical replacement (repainting, lift overhauls, pump replacements) meet those costs with emergency levies, which is precisely the practice that erodes resident trust.

## 3. Reconciliation, Surplus and Deficit

At the end of the service year, actual spend is reconciled against the budget:

- **Surplus** — credited to residents (offset against the next contribution) or carried forward, per the agreement. Absorbing it silently into the manager's or landlord's account is the classic breach of trust in Nigerian estate management.
- **Deficit** — recovered per the covenant: as a further contribution, or (where the agreement says so) as a debt on the tenancy ledger collectible with rent. A demand cannot backdate services nobody budgeted or approved.
- **Statement of account per unit** — each resident receives a statement showing contributions demanded, payments made, the unit's share of actual spend, and the closing balance. Atrium's service charge monitor produces this per unit; a manual estate should match it with a spreadsheet and a disciplined close.

## 4. The Records an Estate Must Be Able to Produce

When a resident's counsel writes — or a recovery-of-premises suit tests the arrears claimed — the estate manager must produce:

- The tenancy agreement with the service charge covenant
- The approved budget and its approvals
- Invoices and receipts for the spend claimed
- The per-unit ledger of contributions demanded and paid
- The year-end reconciliation and surplus/deficit treatment
- The audit trail: who recorded each entry, and when

Estates that cannot produce these lose recoverability disputes they should win, regardless of whether the money was honestly spent. The ledger, not the manager's recollection, is the evidence.

## 5. VAT, and Keeping Rent and Service Charge Separate

Tax treatment of rent, management fees and service-charge components depends on the parties, mandate, registration status, transaction facts and applicable law. Do not infer an exemption, taxable classification or rate from a property label. Keep rent, service charges, agency fees and any tax amounts in separate records, and have the classification and effective rule reviewed in Operations → Financials → Tax & Compliance before relying on it. A rent default under state tenancy law should not be confused with a service-charge debt under the covenant.

## 6. How Atrium Enforces the Standard

- **Per-unit service charge** on each unit's ledger with its own payment status — paid, partial, outstanding — never merged into rent
- **Service charge monitor** with per-unit status and demand tracking
- **Payment proofs and receipts** attached to ledger entries, producing the audit trail
- **Owner statements** separating management fees, operational spend and net yield
- **Demand and quit-notice workflows** on the firm's letterhead, carrying the ledger's numbers

## Conclusion

Service charge governance is not a finance nicety — it is the difference between an estate whose arrears are recoverable in court and one whose demands are resented and refused. Budget it, reconcile it, evidence it. The estates that do are the ones where residents pay.
        `,
    },
];

const ATRIUM_COMPLIANCE_DOCS: ComplianceDoc[] = [
    {
        icon: <ShieldCheckIcon className="w-6 h-6 text-indigo-600" />,
        title: 'NDPA & Tenancy Data Security',
        description: 'Comprehensive guide on how Atrium protects sensitive tenant information, lease agreements, guarantors data, and financial records in strict compliance with the Nigerian Data Protection Act (NDPA) 2023.',
        badge: 'Security',
        badgeColor: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    },
    {
        icon: <DocumentIcon className="w-6 h-6 text-amber-600" />,
        title: 'Tenancy Law Compliance Guide',
        description: 'An overview of statutory requirements for rent collection, quit notices, and tenancy agreements across all 36 Nigerian states and the FCT — each state has its own tenancy and recovery of premises law — and how Atrium helps maintain audit-ready records.',
        badge: 'Legal',
        badgeColor: 'bg-amber-50 text-amber-700 border-amber-200',
    },
    {
        // R32: the two PLATFORM-level docs render under BOTH products'
        // Security tabs — they state the company's compliance posture,
        // which is genuinely product-neutral.
        icon: <ShieldCheckIcon className="w-6 h-6 text-indigo-600" />,
        title: 'ISO 27001 Alignment Statement',
        description: 'The Atrium platform is built against the ISO 27001:2022 information security framework. This document outlines our security controls across access management, incident response, encryption, and audit logging.',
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

const ATRIUM_GUIDES: Guide[] = [
    {
        id: 'atrium-getting-started',
        title: 'Getting Started with Atrium OS',
        description: 'A complete walkthrough to set up your property portfolio, add your first tenants, and configure automated billing structures.',
        tag: 'Beginner',
        readTime: '6 min read',
        content: `
## Welcome to Atrium

Atrium is designed to be the central nervous system of your property management operations. This guide will walk you through the essential first steps to get your portfolio online.

### 1. Configure Your Portfolio

Your first task is to mirror your physical properties in the digital workspace.
- Navigate to the **Properties** tab.
- Click **Add Property**.
- **Define the Asset:** Is it a residential block, a commercial plaza, or a mixed-use facility?
- **Ownership Type:** Select whether this is an "Owned" property (your personal portfolio) or a "Managed" property (you are acting as an agent). This setting determines how Atrium calculates your management fees.
- **Generate Units:** Use the bulk unit generator to quickly create spaces (e.g., Apt 101, Apt 102).

### 2. Onboard Tenants

Once your physical spaces are mapped, it's time to bring in the occupants.
- Go to the specific Property, click the **Units** tab.
- For any vacant unit, click the hover menu and select **Add Tenant**.
- Input the tenant's primary contact details, emergency contacts, and upload the signed lease agreement.
- **Lease Terms:** Set the rent cycle (monthly, annually), the commencement date, and the expiration date. Atrium will automatically calculate when the next payment is due.

### 3. Automated Invoicing & Financials

The true power of Atrium lies in its financial automation.
- As leases approach their expiration or payment dates, Atrium will generate pending invoices.
- You can log payments directly against these invoices, which instantly updates the property's financial dashboard.
- For "Managed" properties, navigate to the **Financials** tab to view your automatically calculated Management Fees Earned, separating your revenue from the landlord's yield.

### Next Steps

Now that your core data is in the system, you can begin utilizing the Maintenance log and Messaging features to interact with your tenants and vendors.

**Pro-tip:** Use the Property Tags feature to categorize properties by type (e.g., *Residential*, *Commercial*, *Mixed-Use*) for easier portfolio filtering and reporting.
        `,
    },
    {
        id: 'atrium-rent-sc-reconciliation',
        title: 'Multi-Unit Rent & Service Charge Reconciliation',
        description: 'The monthly reconciliation workflow for landlords and estate managers: matching bank inflows to unit ledgers, tracing every service charge naira to a budget line, closing the month, and issuing owner statements.',
        tag: 'Finance',
        readTime: '9 min read',
        content: `
## Why Reconciliation Is the Job

Rent collection is easy to start and hard to keep honest. In a multi-unit estate, the same month brings rent, service charge, part-payments, transfers with no payer name, and the occasional double payment. The manager's real work is the monthly close: every naira received is matched to a unit and a charge, every unmatched amount is chased, and the owner's statement can survive an audit.

This is the workflow Atrium's ledger was designed around.

## 1. Keep the Streams Separate From Day One

Reconciliation fails at the point of entry, not at month end. Set up each unit's ledger with distinct streams:

- **Rent** — the amount and frequency fixed by the tenancy agreement
- **Service charge** — the contribution fixed by the approved budget, with its own frequency and, ideally, its own line on demands
- **Other debits** — damages, legal costs, levies — posted only against the covenant that authorizes them

If demands go out with rent and service charge folded into one figure, part-payments become unallocable: did the resident pay the rent and skip the service charge, or the reverse? Post the streams separately and part-payments stay interpretable.

## 2. The Monthly Close, Step by Step

1. **Pull the bank statement and the ledger side by side.** Export the month's inflows; open the ledger's payment log.
2. **Match every inflow to a unit and a charge.** In Atrium, log the payment against the specific invoice — rent or service charge — and the unit's ledger updates instantly, issuing a receipt as it posts. Outside Atrium, keep the same rule manually: no credit without a payer, a unit, and a charge.
3. **Handle the problem transfers:** no payer name (check the amount against open invoices; if ambiguous, message the resident before posting), part-payment (post against the agreed priority — usually rent first unless your covenant says otherwise — and record the outstanding balance), and double payment (flag it, notify the resident, credit or refund).
4. **Reconcile service charge against its budget.** Total contributions demanded vs. budgeted; total spend vs. budget lines. Any line running materially over budget is flagged now, not discovered at year end.
5. **Age the arrears.** The ledger should show, per unit: what is due, what is paid, what is outstanding, and how many days old the oldest arrears are. This aging drives the next month's escalation (see the arrears recovery guide).
6. **Issue the owner statement.** For managed properties, the close produces the owner's statement: gross rent collected, service charge collected and spent, management fees earned, expenses, and the remittance due. Keep management fees as their own line — commingling fee income with owner money is the fastest way to lose an owner's confidence.

## 3. The Discipline That Makes It Survive Audit

- **Close the month on a fixed day**, and don't post to a closed month without a visible correction entry.
- **Every entry carries its evidence** — a receipt, a transfer reference, a payment proof. Atrium attaches payment proofs to ledger entries; a manual ledger should staple the same.
- **Segregate duties** where you have staff: the person who collects does not also be the only person who reconciles.
- **Reconcile the service charge fund separately** — it is the residents' money held for their services; the reconciliation proves it was spent on them.

## 4. What "Done" Looks Like

A month is closed when: every inflow is allocated, every part-payment is posted with its balance, the service charge accounts reconcile to their budget, arrears aging is current, and the owner statement has gone out. Ten minutes of daily posting and one focused close beat three panicked days before the owner's visit.
        `,
    },
    {
        id: 'atrium-lease-renewal-arrears',
        title: 'Lease Renewal & Arrears Recovery Workflow (Nigeria)',
        description: 'The statutory-aware workflow for expiring tenancies and defaulting tenants: renewal windows, notice periods, demand letters, the notice of owner\u2019s intention to recover premises, and the records that make arrears stand up in court.',
        tag: 'Workflow',
        readTime: '11 min read',
        content: `
## Two Clocks, One Ledger

Every tenancy runs two clocks: the **term clock** (when the lease ends, and when renewal must be decided) and the **payment clock** (when rent falls due, and when default begins recovery). Nigerian practice rewards the manager who works both clocks from the ledger, not from memory — because notices served late or out of sequence reset the entire recovery timeline.

**The legal geography first:** tenancy in Nigeria is state law. Every state and the FCT has its own tenancy and recovery-of-premises statute, and the notice periods, notice forms, and procedures differ between them. This guide sets out the general workflow; **confirm your state's specific periods and rules before serving anything** — that check is a feature of professional practice, not an optional extra.

## 1. The Renewal Window

- **Open a renewal review 90 days before lease end.** Atrium's unit cards surface the tenancy end date and its term progress; treat anything inside 90 days as the working window.
- **Decide the posture:** renew at the same terms, renew with a rent review (if the agreement has a review clause, follow its mechanism — dates, formula, notice), or let the tenancy run into a periodic holding-over.
- **Serve renewal decisions in writing** within whatever notice window the agreement or state law gives — an agreed renewal signed before expiry avoids the tenancy lapsing into an unintended periodic term with different notice rules.
- **On renewal, refresh the ledger set-up**: new term dates, reviewed rent, the service charge contribution for the new service year, and the resident's contact details.

## 2. Rent Review, Honestly

A rent review is a proposal, not a decree. The clean sequence: review clause check → written review notice served per the clause → negotiation where the tenant objects → new rate documented in the renewed agreement. Quietly loading a higher figure on the next demand without a review notice is how Nigerian tenancies end up in court before the manager intended.

## 3. Arrears Escalation Ladder

When the payment clock runs out, escalate in order, and let each step write itself into the ledger:

1. **Payment reminder** on the due date (Atrium schedules WhatsApp/SMS reminders per unit).
2. **Rent demand notice on the firm's letterhead** — formal, dated, stating the amount and the period it covers, and delivered per the tenancy agreement's notice clause (in person, under the door, by registered means — keep proof of service). Atrium drafts these against the ledger's numbers.
3. **Ledger statement to the resident** — the full account: every demand, every payment, the running balance. Disputes usually die here, because the arithmetic is visible.
4. **Notice to quit** if default continues and recovery is the course — **the notice period generally tracks the tenancy period** (a yearly tenancy typically requires six months' notice; monthly, one month; weekly, one week — with state statutes adjusting these, e.g., Lagos' Tenancy Law 2011 for its own tenancies; confirm yours).
5. **Notice of the owner's intention to recover the premises** after the quit notice expires — in Lagos this is the familiar 7-day notice; other states differ.
6. **Recovery proceedings** in the court the state's law assigns, on the ledger as evidence.

Two hard rules: never accept part-payment in a way that concedes a new tenancy after a notice has run (note it "received on account, without prejudice to the notice") — state law governs the effect of such payments; and keep every notice, every proof of service, and every ledger entry in the unit's records, because that bundle is the case.

## 4. What the Ledger Contributes to Court

In a recovery action the landlord proves the tenancy, the arrears, and the notices. The ledger is that proof: the tenancy agreement and its dates; demands issued and dates of service; payments received and applied; the running balance; and the notices in sequence. Atrium's unit ledgers, demand records and notices are organized so that bundle exports as one story; a manual estate should keep the same discipline — one file per tenancy, chronologically complete.

## 5. The Renewal Discipline That Avoids the Ladder

Most arrears cases begin as renewal failures: a tenancy nobody reviewed, a review nobody served, a default nobody noticed for two terms. Work the term clock at 90 days, keep the ledger current, and the recovery ladder becomes the exception it should be.
        `,
    },
    {
        id: 'atrium-ledger-governance',
        title: 'Tenancy Ledger Governance',
        description: 'The record-keeping standard for tenancy ledgers: what every entry must carry, how receipts and payment proofs bind to entries, who may alter the ledger and how, retention under the NDPA, and the month-end owner statement.',
        tag: 'Governance',
        readTime: '8 min read',
        content: `
## The Ledger Is the Estate's Memory

Six years after a tenancy ends, the questions still come: from the owner ("what did we collect in 2023?"), from a resident ("I paid my service charge — where is it?"), from counsel, from an auditor. The difference between an estate that answers in minutes and one that answers in litigation is ledger governance — the standing rules by which money in and money out get recorded.

These are the rules Atrium enforces in software. They are equally the standard for a paper or spreadsheet ledger.

## 1. The Anatomy of a Compliant Entry

Every ledger entry, without exception, carries:

- **Date** — the value date of the money, not the date someone got around to recording it
- **Unit and party** — which unit, which tenancy, which resident
- **Stream** — rent, service charge, or other debit (damages, levies), each a separate column
- **Amount and direction** — debit (demand) or credit (payment)
- **Instrument** — the receipt number for a payment; the demand or invoice reference for a debit
- **Running balance** — per stream, per unit

If any field is missing the entry is not a record; it is an anecdote.

## 2. Receipts, and the Binding Rule

Every credit posts **with** a receipt, sequentially numbered, issued to the resident the day the money is recognized — and where payment is by transfer, the transfer reference rides with the entry. The receipts sequence is the ledger's spine: gaps in a receipts sequence are what an opposing counsel looks for first. Atrium issues receipts per payment against the resident's tenancy; a manual estate runs the same rule with a receipt book — the counterfoil stays with the ledger.

## 3. Who May Touch the Ledger, and How

- **Posting** — any authorized clerk may post entries that carry their evidence.
- **Corrections** — never overwrite or delete. A wrong entry is reversed by a dated correction entry that shows both the error and the fix; the audit trail records who made each entry and each correction.
- **Segregation** — whoever collects cash is never the sole reconciler of the ledger.
- **Close** — the month closes on a fixed day; post-close changes happen only as visible corrections.

## 4. Statements: the Ledger's Public Face

- **Resident statement** — issued on demand and at each month end: demands, payments, balance per stream. Most disputes end at a clear statement.
- **Owner statement** — for managed properties, monthly or quarterly: gross collections, service charge collected and spent against budget, management fees earned as their own line, expenses, remittance due.
- **The service charge fund** reconciles separately, because it is the residents' money held for their services.

## 5. Retention and the NDPA

A tenancy file has a financial leg and a personal-data leg, and the two have different clocks. Financial prudence and audit expectations point to retaining tenancy financial records for years beyond the end of the tenancy; the NDPA 2023 requires personal data to be kept no longer than its purpose requires and disposed of securely at the end of the retention period. The practical reconciliation: set a written retention schedule (what is kept, for how long, who signs off disposal), keep only the personal data the schedule justifies, and honor it. Atrium's records carry this structure; write yours down either way.

## 6. The Test

One question measures ledger governance: **can the estate produce, for any unit and any month in the retained period, the demands, the payments with their receipts, the running balance, and who recorded each entry — in one file, in minutes?** If yes, the ledger governs the estate. If no, the estate governs the ledger.
        `,
    },
];

// What's New — the ATRIUM surface's releases only (audience: atrium +
// komplete-suite items that touch the property workspace). The cross-
// product filter buttons are retired with the shared page.
const WHATS_NEW: WhatsNewRelease[] = [
    {
        version: 'v2.5.0',
        date: 'December 2026',
        title: 'Quiet Winter Release: Landing Pages & Brand Separation',
        audience: ['atrium'],
        category: 'improvement',
        items: [
            { label: 'Atrium Landing, Recomposed', body: 'The /atrium page received the composition pass — hero, rail features, the estate walkthrough frame and the framed close were retuned for visual hierarchy and one idea per band.' },
            { label: 'Estate Walkthrough on the New Units Console', body: 'The interactive property/unit walkthrough on the landing page now runs the app\'s current Units console design — health dots, occupancy chips, arrears tokens and calm unit cards — instead of the old card style.' },
            { label: 'Resources, On Their Own Page', body: 'Atrium\'s resources now live on their own URL (this page) — property-management content only: guides, white papers, compliance and release notes, with no shared surface and no toggles. Substantive new guides shipped with it: rent & service charge reconciliation, lease renewal & arrears recovery, and tenancy ledger governance.' },
            { label: 'Product-Scoped Assistant', body: 'ARIA is Atrium\'s assistant voice across the product and its web surface — scoped to the property workspace.' },
        ],
    },
    {
        version: 'v2.4.0',
        date: 'August 2026',
        title: 'AI Capabilities + Pricing Overhaul + ICM Migration',
        audience: ['atrium', 'komplete'],
        category: 'feature',
        items: [
            { label: 'Product-Specific AI Section', body: 'AI Capabilities now shows ARIA (revenue intelligence, tenant data protection, portfolio security) for Atrium — no more generic copy.', badge: 'Both' },
            { label: 'Atrium Monthly Billing', body: 'Atrium now supports monthly billing (was annual-only). Starter N49K/mo, Growth N96.5K/mo, Pro N200K/mo at the time of release — release-date pricing; current rates live in the app’s billing page and may differ. 20% premium over annual.' },
            // AUDIT REMEDIATION P0.4 (2026-12-18): this historical release
            // note advertised a Komplete subscription price on a public page.
            // Komplete is internal-only (owner decision D3) — historical
            // release notes must not advertise a current Komplete price. The
            // add-ons-sold-separately message (still true) is kept; the
            // internal product name and price are gone.
            { label: 'Add-ons Sold Separately', body: 'Add-ons are sold separately from every plan — Sentry Pass (visitor management) is always a separate add-on with its own trial and pricing.' },
            { label: 'Core Naming Collision Fixed', body: 'Atrium "Core" renamed to "Starter". No more confusion between free and paid tiers.' },
            { label: 'WhatsApp Unlimited', body: 'Atrium WhatsApp rent and demand notices are unlimited on every plan (fair use). The earlier 100–250/month caps no longer apply.' },
            { label: '30-Day Money-Back Guarantee', body: 'All annual plans now include a 30-day money-back guarantee. Displayed on pricing section.' },
        ],
    },
    {
        version: 'v2.3.0',
        date: 'August 2026',
        title: 'Landing Page Redesign + Mobile Nav + New Sections',
        audience: ['atrium', 'komplete'],
        category: 'feature',
        items: [
            { label: 'Mobile Hamburger Menu', body: 'Full-screen overlay menu for mobile users (was missing entirely). Products, Features, Pricing, How It Works, Resources, Contact, Log In, Start Free Trial.' },
            { label: 'Mobile Sticky CTA Bar', body: 'Fixed bottom bar with "Talk to Sales" + "Start Free Trial" buttons on mobile.' },
            { label: 'WhatsApp FAB', body: 'Floating WhatsApp action button for instant chat.' },
            { label: 'How It Works Section', body: '3-step guide with product-specific content (Atrium: property setup + rent collection).' },
            { label: 'Testimonials + FAQ + Final CTA', body: '3 new sections added: testimonials carousel, FAQ accordion, final CTA band.' },
        ],
    },
    {
        version: 'v2.2.0',
        date: 'August 2026',
        title: 'Security Hardening + Idempotency + Soft Delete',
        audience: ['atrium', 'komplete'],
        category: 'security',
        items: [
            { label: 'Impersonation Token Fix', body: 'Replaced unsigned ?impersonate=email URL param with server-verified, short-lived, single-use tokens. Founder-only creation via createImpersonationToken mutation.' },
            { label: 'API Key Security', body: 'Gemini API key no longer stored in localStorage. Held in-memory only, cleared on logout.' },
            { label: 'Push Notification Auth', body: 'markNotificationRead + markAllNotificationsRead now verify caller ownership before patching.' },
            { label: 'Portal Auth Hardening', body: '4 critical portals.ts mutations now require requireFirmUser + cross-firm ownership verification.' },
            { label: 'Idempotency Keys', body: '5 critical tables (tasks, payment_proofs, termsAcceptance, subscriptionRequests, subscriptionAddons) now support idempotencyKey dedup.' },
            { label: 'Identity Guardrail Split-Brain Fix', body: 'Eliminated dual identity guardrail systems. Single source of truth via constants/identityGuardrails.ts.' },
        ],
    },
    {
        version: 'v2.1.0',
        date: 'August 2026',
        title: 'Proactive Intelligence Engine + Conversation Memory',
        audience: ['atrium', 'komplete'],
        category: 'feature',
        items: [
            { label: 'Deadline Scanner', body: 'Scans tasks, events, and service charges for overdue/upcoming deadlines every 6 hours. Creates proactive_insights records.' },
            { label: 'Anomaly Detector', body: 'Daily detection of high defaulter ratios, unassigned properties, unread messages.' },
            { label: 'Cross-Session Memory', body: 'AI conversations are summarized nightly and injected into new sessions for continuity.' },
        ],
    },
    {
        version: 'v1.9.0',
        date: 'July 2026',
        title: 'Landing Page Redesign + SCE Calculator',
        audience: ['atrium'],
        category: 'improvement',
        items: [
            { label: 'New Brand System', body: 'Warm Paper background, Space Grotesk display type, duotone brand-tinted hero imagery.' },
            { label: 'SCE Calculator', body: 'Property managers can model portfolio (units + average rent) and see per-tenant SCE for each tier.' },
            { label: 'Image Cycling', body: 'Hero images auto-rotate through 3 photos per product with crossfade transitions.' },
        ],
    },
    {
        version: 'v1.7.0',
        date: 'June 2026',
        title: 'Sentry Pass (VMS) + Role-Based ToS',
        audience: ['atrium'],
        category: 'feature',
        items: [
            { label: 'Sentry Pass VMS', body: 'Visitor management with 6-digit codes, QR passes, gatekeeper terminal, offline fallback. 30-day free trial, then N15K/mo add-on at the time of release (the current add-on price is ₦7,500/month).' },
            { label: 'Role-Based ToS', body: 'Per-role terms version tracking. Only affected roles see re-acceptance prompts when their version bumps.' },
            { label: 'Deactivated Member State', body: 'Soft-deactivation with audit trail. Deactivated users cannot log in but their historical contributions remain attributed.' },
        ],
    },
    {
        version: 'v1.5.0',
        date: 'Earlier 2026',
        title: 'PracticePro Systems Limited + Product Foundation',
        audience: ['atrium', 'komplete'],
        category: 'feature',
        items: [
            { label: 'Parent Company', body: 'Renamed to PracticePro Systems Limited.' },
            { label: 'Product-Aware Architecture', body: 'Product-aware surfaces across documents, contacts, compose, messages, calendar, and portal settings — the workspace adapts to the product you run.' },
            { label: 'NDPA 2023 Compliance', body: 'Privacy Policy, Data Processing Agreement, Cookie Policy, and DPO appointment.' },
        ],
    },
];

// ─── THE PAGE ────────────────────────────────────────────────────────────────

const AtriumResourcesPage: React.FC<AtriumResourcesPageProps> = ({
    onBack, onPrivacyClick, onTermsClick, onCookieClick, onDPAClick,
    applyDocumentIdentity, onStartTrial, onContactSales, onUsageClick, onPortalTermsClick,
}) => (
    <ResourcesShell
        product="atrium"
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
        papers={ATRIUM_WHITE_PAPERS}
        guides={ATRIUM_GUIDES}
        complianceDocs={ATRIUM_COMPLIANCE_DOCS}
        whatsNew={WHATS_NEW}
        heroIntro="PropTech research, compliance documentation, and product guides to help you get the most from Atrium — and scale your property management operations."
        papersBlurb="Original research on property technology, compliance, and agency management"
        guidesBlurb="Step-by-step guides for getting the most from Atrium"
        securityBlurb="Our formal compliance posture and security documentation"
        trialLine="Start Atrium free — no credit card required. Starter and Growth plans include a 30-day trial."
    />
);

export default AtriumResourcesPage;
