/**
 * VEGA — 15-MATTER NIGERIAN LITIGATION DEMO PORTFOLIO (seed data)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * PHASE 1/9 of the matter-view audit: the authored story data behind the
 * demo litigation portfolio. This module is PURE DATA + pure deterministic
 * composers — no React, no Convex, no side effects — so it is importable by
 * BOTH the server seeder (convex/demoVegaLitigation.ts) and the client demo
 * fallback (src/utils/demoData.ts) without bundling one into the other.
 *
 * EVERY record below is fictional demo data. Party names, judicial officers,
 * opposing counsel, amounts and case numbers are invented illustrations;
 * suit numbers are synthetic demo labels, never real registered proceedings.
 * Every document carries the DEMO — FICTIONAL DOCUMENT — NOT FOR FILING
 * warning in its preview content; every amount is synthetic but commercially
 * plausible and labelled where it could be mistaken for a statutory tariff.
 *
 * Rerun safety: every record carries a stable seed key (VEGA-LIT-08 …
 * VEGA-LIT-15, plus VEGA-LIT-15T — the appeal's parent trial record, created
 * so the appellate matter's parentMatterId is NEVER broken). The seeder
 * recognises seeded rows by demo seed key / idempotency key and skips them;
 * user edits to seeded rows are never reset.
 *
 * Portfolio coverage (procedural stages across the slots):
 *   08 Coralview   — part-heard trial (recovery of premises, Magistrates')
 *   09 Northstar   — newly filed; service, pleadings, summary judgment
 *   10 Kora        — active interlocutory applications + compliance orders
 *   11 Eastbridge  — interlocutory injunction + substantive dispute (PRIVATE)
 *   12 Daramola    — evidence closed; written addresses; judgment pending
 *   13 Kestrel     — regulatory judicial review; directions → substantive
 *   14 Okeke Estate— newly filed probate dispute (caveat)
 *   15T Arise trial— judgment delivered; post-judgment enforcement (garnishee)
 *   15 Arise CA    — appellate matter linked to 15T (record, briefs, stay)
 */

// ─── Seed identity ───────────────────────────────────────────────────────────

export const VEGA_LITIGATION_SEED_VERSION = "2026-12-26.1";

/** PHASE 2.4: the endorsement-category vocabulary (mirrors proceedings.ts). */
export const ENDORSEMENT_CATEGORIES = [
  "appearance",
  "adjournment",
  "order",
  "costs",
  "substituted_service",
  "further_address",
  "ruling",
  "other",
] as const;
export type EndorsementCategory = (typeof ENDORSEMENT_CATEGORIES)[number];

// ─── Spec shapes ─────────────────────────────────────────────────────────────

export type DemoActor = "partner" | "associate" | "paralegal";

export interface DemoSittingSpec {
  seedKey: string;
  /** The day the court sat — ALWAYS today-or-past at seed time. */
  sittingDate: string;
  category: EndorsementCategory;
  purpose: string;
  appearances: string[];
  /** What transpired — the endorsement body, one authored paragraph per entry. */
  transpired: string[];
  ordered?: string[];
  costs?: string;
  nextAdjourned?: { date: string; purpose: string };
}

export interface DemoApplicationSpec {
  seedKey: string;
  party: "ours" | "opposing";
  applicationType: string;
  description: string;
  filedOn: string;
  returnDate?: string;
  linkedSittingSeedKey?: string;
  decided?: { on: string; outcome: string };
  note?: string;
}

export interface DemoOrderSpec {
  seedKey: string;
  orderType: string;
  description: string;
  madeOn: string;
  linkedSittingSeedKey?: string;
  deadline?: {
    date: string;
    source: "verbatim" | "manual";
    windowDays?: number;
    counting?: "days" | "months";
  };
  compliedOn?: string;
  note?: string;
}

export interface DemoNoteSpec {
  seedKey: string;
  title: string;
  content: string;
  author: DemoActor;
  date: string;
}

export interface DemoTaskSpec {
  seedKey: string;
  title: string;
  description: string;
  assignee: DemoActor;
  dueDate: string;
  status: "done" | "in-progress" | "pending";
  priority: "high" | "medium" | "low";
  checklist?: string[];
  doneAt?: string;
}

export interface DemoExtraEventSpec {
  seedKey: string;
  title: string;
  type: string;
  date: string;
  description?: string;
  court?: string;
}

export interface DemoDocumentSpec {
  seedKey: string;
  title: string;
  documentType: string;
  dateFiled: string;
  courtProcess?: boolean;
  /** Structured preview fields — composed into the standard demo layout. */
  doc: {
    intro: string;
    paragraphs?: string[];
    reliefs?: string[];
    grounds?: string[];
    affidavitParagraphs?: string[];
    exhibitRefs?: string[];
    signatureNote?: string;
  };
}

export interface DemoFeeSpec {
  seedKey: string;
  label: string;
  feeKind: string;
  amountNaira: number;
  incurredOn: string;
  paidOn?: string;
  notes?: string;
}

export interface DemoTrustSpec {
  seedKey: string;
  type: "deposit" | "withdrawal" | "transfer";
  amountNaira: number;
  description: string;
  date: string;
  reference?: string;
}

export interface DemoLitigationMatterSpec {
  seedKey: string;
  title: string;
  suitNumber: string;
  court: string;
  judicialDivision: string;
  practiceArea: string;
  type: string;
  stage: string;
  description: string;
  client: { name: string; email: string; phone: string };
  assigned: DemoActor[];
  isPrivate?: boolean;
  presidingJudge?: string;
  opposingCounsel?: string;
  appeal?: {
    parentSeedKey: string;
    appealNumber: string;
    appealType: "final" | "interlocutory";
    whoAppealed: "client" | "opposing";
  };
  /** Set on the appellate PARENT so the originator's appeal state flips. */
  marksOnAppeal?: boolean;
  sittings: DemoSittingSpec[];
  applications: DemoApplicationSpec[];
  orders: DemoOrderSpec[];
  notes: DemoNoteSpec[];
  tasks: DemoTaskSpec[];
  extraEvents: DemoExtraEventSpec[];
  documents: DemoDocumentSpec[];
  fees: DemoFeeSpec[];
  trust: DemoTrustSpec[];
}

// ─── Deterministic composers (pure — the content is authored data) ───────────

const NG_DAY = (dayKey: string): string => {
  const [y, m, d] = dayKey.split("-");
  return `${d}/${m}/${y}`;
};

/** The canonical court-endorsement jacket format (same grammar the live
 *  composer emits): Date → Appearances → Endorsement body → Next Adjourned. */
export function composeEndorsementJacket(s: {
  sittingDate: string;
  court: string;
  suitNumber: string;
  appearances: string[];
  transpired: string[];
  ordered?: string[];
  costs?: string;
  nextAdjourned?: { date: string; purpose: string };
}): string {
  const lines: string[] = [
    `Date: ${NG_DAY(s.sittingDate)}`,
    "",
    "Appearances:",
    ...s.appearances.map((a) => `- ${a}`),
    "",
    "Endorsement:",
    ...s.transpired,
  ];
  if (s.ordered?.length) {
    lines.push("", "Court:", ...s.ordered.map((o) => `- ${o}`));
  }
  if (s.costs) lines.push("", `Costs: ${s.costs}`);
  if (s.nextAdjourned) {
    lines.push("", `Next Adjourned Date: ${NG_DAY(s.nextAdjourned.date)} — For ${s.nextAdjourned.purpose}`);
  }
  return lines.join("\n");
}

/** Structured demo document preview content (the Documents tab reads this). */
export function composeDemoDocument(
  spec: Pick<DemoDocumentSpec, "doc"> & {
    matterTitle: string;
    suitNumber: string;
    court: string;
    judicialDivision?: string;
    docTitle: string;
    filingPosture: string;
  }
): string {
  const lines: string[] = [
    "⚠ DEMO — FICTIONAL DOCUMENT — NOT FOR FILING",
    "Synthetic demonstration content. No court, registry or party named here has issued, received or filed this document.",
    "",
    spec.court + (spec.judicialDivision ? ` — ${spec.judicialDivision}` : ""),
    `Suit No: ${spec.suitNumber} (demo)`,
    "",
    "BETWEEN:",
    `    ${spec.matterTitle.replace(/ \(DEMO\)$/, "")} — as captured in the matter record`,
    "",
    spec.docTitle.toUpperCase(),
    `(${spec.filingPosture})`,
    "",
    spec.doc.intro,
    "",
    ...(spec.doc.paragraphs ?? []).flatMap((p, i) => [`${i + 1}. ${p}`, ""]),
  ];
  if (spec.doc.reliefs?.length) {
    lines.push("RELIEFS SOUGHT:", ...spec.doc.reliefs.map((r: string) => `a. ${r}`), "");
  }
  if (spec.doc.grounds?.length) {
    lines.push("GROUNDS:", ...spec.doc.grounds.map((g) => `- ${g} [AUTHORITY TO BE VERIFIED]`), "");
  }
  if (spec.doc.affidavitParagraphs?.length) {
    lines.push(
      "SUPPORTING PARAGRAPHS (SWORN):",
      ...spec.doc.affidavitParagraphs.map((p, i) => `${i + 1}. ${p}`),
      ""
    );
  }
  if (spec.doc.exhibitRefs?.length) {
    lines.push("EXHIBITS:", ...spec.doc.exhibitRefs.map((e) => `- ${e}`), "");
  }
  lines.push(
    spec.doc.signatureNote ||
      "Signature block: [DEMO PLACEHOLDER — no court seal, filing receipt or proof of service is fabricated by this document].",
    "",
    "DEMO — FICTIONAL DOCUMENT — NOT FOR FILING."
  );
  return lines.join("\n");
}

// ─── The portfolio ───────────────────────────────────────────────────────────

const J = "for the Claimant";

export const VEGA_LITIGATION_PORTFOLIO: DemoLitigationMatterSpec[] = [
  {
    seedKey: "VEGA-LIT-08",
    title: "Coralview Estates Ltd v. Okafor & Anor (DEMO)",
    suitNumber: "MCA/YBA/0512/2025 (demo)",
    court: "Lagos State Magistrates' Court",
    judicialDivision: "Yaba Magisterial District",
    practiceArea: "Litigation",
    type: "Civil Litigation",
    stage: "Trial",
    description:
      "Recovery of premises: possession of Flat 4, Coralview Close, Yaba, and outstanding occupation charges. Part-heard before the trial magistrate (demo) — claimant's witness examined, defence to open. Demo matter with fictional parties.",
    client: { name: "Coralview Estates Ltd (DEMO)", email: "client.coralview@demo.vega.pp-suite.test", phone: "+2340100000021" },
    assigned: ["partner", "associate", "paralegal"],
    presidingJudge: "Hon. Magistrate T. A. Adeyemo (demo)",
    opposingCounsel: "Uzo & Partners (demo)",
    sittings: [
      {
        seedKey: "VEGA-LIT-08:ENDORSEMENT:01",
        sittingDate: "2025-09-16",
        category: "appearance",
        purpose: "Mention",
        appearances: [`K. Okonkwo ${J}`, "No appearance for the Defendants"],
        transpired: [
          "Claimant's counsel announced appearance. The court confirmed that none of the two defendants was in court and no process server return was on the file for the 2nd defendant.",
        ],
        ordered: ["Claimant to regularise service on the 2nd defendant; matter to be mentioned on the next date for proof of service."],
        nextAdjourned: { date: "2025-10-21", purpose: "Proof of service and mention" },
      },
      {
        seedKey: "VEGA-LIT-08:ENDORSEMENT:02",
        sittingDate: "2025-10-21",
        category: "substituted_service",
        purpose: "Motion for substituted service",
        appearances: [`K. Okonkwo ${J}`, `E. Nwachukwu for the Defendants (1st defendant only)`],
        transpired: [
          "Claimant's motion for substituted service on the 2nd defendant was moved and not opposed by the 1st defendant's counsel.",
          "Counsel explained the repeated failed attempts to serve the 2nd defendant personally at the demised premises, with the process server's endorsed returns on the file.",
        ],
        ordered: [
          "Substituted service granted: the Summons and all subsequent processes to be served on the 2nd defendant by pasting at the demised premises and by courier to his last known address.",
        ],
        costs: "Costs of ₦50,000 (demo illustrative) awarded against the 2nd defendant.",
        nextAdjourned: { date: "2026-01-20", purpose: "Trial" },
      },
      {
        seedKey: "VEGA-LIT-08:ENDORSEMENT:03",
        sittingDate: "2026-01-20",
        category: "appearance",
        purpose: "Trial",
        appearances: [`K. Okonkwo ${J}`, `E. Nwachukwu for the Defendants`],
        transpired: [
          "Trial commenced. Claimant's sole witness (CW1 — the estate facility manager, demo) was sworn, adopted his written statement on oath and tendered the tenancy ledger, the notice of default and the photographs of the demised premises, which were admitted and marked Exhibits C1–C3 (demo exhibits).",
          "Cross-examination of CW1 began and was part-heard at the close of the sitting.",
        ],
        nextAdjourned: { date: "2026-11-24", purpose: "Continuation of trial" },
      },
      {
        seedKey: "VEGA-LIT-08:ENDORSEMENT:04",
        sittingDate: "2026-11-24",
        category: "appearance",
        purpose: "Trial (continuation)",
        appearances: [`K. Okonkwo ${J}`, `E. Nwachukwu for the Defendants`],
        transpired: [
          "Cross-examination of CW1 concluded. The defence indicated it would open its case with one witness (the 1st defendant) at the next date.",
          "The court noted the arrears figure is not in dispute for the pleaded period and directed the parties to explore settlement without prejudice to the hearing.",
        ],
        nextAdjourned: { date: "2027-02-10", purpose: "Defence opening and hearing" },
      },
    ],
    applications: [
      {
        seedKey: "VEGA-LIT-08:APPLICATION:01",
        party: "ours",
        applicationType: "Motion on Notice — substituted service",
        description:
          "Motion on Notice seeking leave to serve the Summons and subsequent processes on the 2nd defendant by substituted means (pasting at the demised premises and courier to last known address), on the ground that personal service has been repeatedly unsuccessful despite diligent attempts.",
        filedOn: "2025-10-06",
        returnDate: "2025-10-21",
        linkedSittingSeedKey: "VEGA-LIT-08:ENDORSEMENT:02",
        decided: { on: "2025-10-21", outcome: "Granted as prayed. Substituted service ordered (demo order)." },
        note: "Filed after the first mention exposed the service gap on the 2nd defendant.",
      },
    ],
    orders: [
      {
        seedKey: "VEGA-LIT-08:ORDER:01",
        orderType: "Substituted service order",
        description:
          "Ordered: leave granted for substituted service of the Summons and all subsequent processes on the 2nd defendant by (a) pasting the processes on the door of Flat 4, Coralview Close, Yaba, and (b) dispatch by courier to the 2nd defendant's last known mailing address. Service so effected deemed good and sufficient.",
        madeOn: "2025-10-21",
        linkedSittingSeedKey: "VEGA-LIT-08:ENDORSEMENT:02",
        note: "Compliance evidenced by the process server's pasting return on file (demo).",
      },
    ],
    notes: [
      {
        seedKey: "VEGA-LIT-08:NOTE:01",
        title: "Client conference — possession strategy and arrears",
        content:
          "Conference with the client's estate manager and company secretary. Confirmed the tenancy ledger exhibits, the two statutory notices served before action, and the arrears computation to date. Client confirms the objective is possession plus the outstanding occupation charges; open to a payment-and-vacate consent at any stage before judgment.",
        author: "partner",
        date: "2025-08-28",
      },
      {
        seedKey: "VEGA-LIT-08:NOTE:02",
        title: "Witness preparation conference — CW1",
        content:
          "Prepared CW1 (facility manager) on the tenancy ledger, the service of notices and the condition photographs. Rehearsed cross-examination themes: notice validity, the arrears computation method and the 2nd defendant's occupancy status. CW1 is comfortable with the documents; the ledger extract was re-paginated for the witness bundle.",
        author: "associate",
        date: "2026-01-12",
      },
      {
        seedKey: "VEGA-LIT-08:NOTE:03",
        title: "Post-hearing report — part-heard trial (Jan 2026)",
        content:
          "CW1 testified and Exhibits C1–C3 were admitted without objection. Cross-examination focused on the occupancy charge rate and the notice period; no damaging answers. Defence to open on the next date. Next steps: complete the witness bundle pagination and prepare the hearing note for February 2027.",
        author: "associate",
        date: "2026-01-21",
      },
    ],
    tasks: [
      {
        seedKey: "VEGA-LIT-08:TASK:01",
        title: "Verify service addresses for both defendants",
        description: "Confirm the demised premises address and the 2nd defendant's last known mailing address against the tenancy file before service.",
        assignee: "paralegal",
        dueDate: "2025-10-02",
        status: "done",
        priority: "medium",
        doneAt: "2025-09-30",
      },
      {
        seedKey: "VEGA-LIT-08:TASK:02",
        title: "Arrange substituted service and obtain affidavit of service",
        description: "Brief the process server for pasting at the demised premises and courier dispatch to the 2nd defendant; obtain the sworn affidavit/return of service for the file.",
        assignee: "paralegal",
        dueDate: "2025-11-07",
        status: "done",
        priority: "high",
        doneAt: "2025-11-04",
        checklist: ["Brief process server", "Pasting completed", "Courier despatch logged", "Affidavit of service sworn and filed"],
      },
      {
        seedKey: "VEGA-LIT-08:TASK:03",
        title: "Compile and paginate the claimant's witness bundle",
        description: "Assemble the tenancy ledger, notices, photographs and correspondence as paginated exhibits (C-series) for the part-heard trial.",
        assignee: "associate",
        dueDate: "2027-01-23",
        status: "in-progress",
        priority: "high",
        checklist: ["Ledger extract paginated", "Notices tabbed", "Photographs indexed", "Bundle cover sheet"],
      },
      {
        seedKey: "VEGA-LIT-08:TASK:04",
        title: "Prepare hearing note for defence opening",
        description: "Hearing note for the February 2027 date: cross-examination record of CW1, defence witness anticipated themes, and the occupation-charge computation.",
        assignee: "associate",
        dueDate: "2027-02-05",
        status: "pending",
        priority: "medium",
      },
      {
        seedKey: "VEGA-LIT-08:TASK:05",
        title: "Registry follow-up — certified true copies of the filed processes",
        description: "Obtain certified true copies of the Summons, the substituted service order and the partial hearing record for the client's insurers.",
        assignee: "paralegal",
        dueDate: "2026-12-15",
        status: "in-progress",
        priority: "low",
      },
    ],
    extraEvents: [
      {
        seedKey: "VEGA-LIT-08:EVENT:01",
        title: "Registry follow-up — CTC collection (Coralview, demo)",
        type: "Registry Follow-up",
        date: "2026-12-15",
        description: "Collect certified true copies of the filed processes from the Yaba Magisterial registry.",
        court: "Lagos State Magistrates' Court",
      },
    ],
    documents: [
      {
        seedKey: "VEGA-LIT-08:DOCUMENT:01",
        title: "Writ of Summons & Statement of Claim (Coralview, demo)",
        documentType: "writ_of_summons",
        dateFiled: "2025-08-11",
        courtProcess: true,
        doc: {
          intro: "Writ of Summons issued out of the Lagos State Magistrates' Court, Yaba Magisterial District, claiming possession of the demised premises and outstanding occupation charges.",
          paragraphs: [
            "The Claimant is the owner and landlord of the demised premises known as Flat 4, Coralview Close, Yaba, Lagos State (demo).",
            "The 1st and 2nd Defendants occupied the demised premises under a written tenancy agreement for a fixed term (demo).",
            "The Defendants fell into arrears of occupation charges for the pleaded period and have remained in occupation without the Claimant's consent.",
            "The Claimant caused statutory notices of default and of intention to recover possession to be served on the Defendants, which notices remain uncomplied with.",
          ],
          reliefs: [
            "Possession of the demised premises.",
            "The outstanding occupation charges as pleaded (demo amount).",
            "Mesne profits for the period of over-holding (demo amount).",
            "Costs of this action.",
          ],
          signatureNote: "Signed: [DEMO PLACEHOLDER — Claimant's counsel; no seal or filing receipt fabricated].",
        },
      },
      {
        seedKey: "VEGA-LIT-08:DOCUMENT:02",
        title: "Motion on Notice — substituted service (Coralview, demo)",
        documentType: "motion_on_notice",
        dateFiled: "2025-10-06",
        courtProcess: true,
        doc: {
          intro: "Motion on Notice brought pursuant to the magisterial procedure for substituted service, seeking leave to serve the 2nd Defendant by pasting and courier.",
          paragraphs: [
            "Despite diligent attempts, personal service on the 2nd Defendant could not be effected; the process server's endorsed returns are annexed (demo).",
            "The 2nd Defendant resides at and receives correspondence at the addresses proposed for substituted service.",
          ],
          affidavitParagraphs: [
            "That I am the process server on record and swear to the truth of the endorsed returns annexed.",
            "That the 2nd Defendant has avoided personal service at the demised premises on the occasions particularised.",
          ],
          signatureNote: "Signed: [DEMO PLACEHOLDER — counsel].",
        },
      },
      {
        seedKey: "VEGA-LIT-08:DOCUMENT:03",
        title: "Witness Statement on Oath — CW1 (Coralview, demo)",
        documentType: "witness_statement_on_oath",
        dateFiled: "2026-01-08",
        courtProcess: true,
        doc: {
          intro: "Written statement on oath of the Claimant's facility manager (CW1, demo), adopted at the trial commencing 20 January 2026.",
          paragraphs: [
            "I manage the demised premises for the Claimant and keep the tenancy ledger (Exhibit C1).",
            "The Defendants' occupation-charge account fell into arrears as particularised in the ledger.",
            "I caused the statutory notices to be served and photographed the state of the premises (Exhibits C2–C3).",
          ],
          exhibitRefs: ["Exhibit C1 — Tenancy ledger extract (demo)", "Exhibit C2 — Default notices (demo)", "Exhibit C3 — Condition photographs (demo)"],
        },
      },
      {
        seedKey: "VEGA-LIT-08:DOCUMENT:04",
        title: "Exhibit Index — Claimant's bundle (Coralview, demo)",
        documentType: "list_of_documents",
        dateFiled: "2026-01-08",
        doc: {
          intro: "Paginated index of the Claimant's trial exhibits as admitted in the part-heard proceedings.",
          paragraphs: ["The index tracks each C-series exhibit, its pagination and the date of admission."],
          exhibitRefs: ["C1 — Tenancy ledger", "C2 — Statutory notices", "C3 — Photographs", "C4 — Tenancy agreement (to be tendered on defence opening)"],
        },
      },
    ],
    fees: [
      { seedKey: "VEGA-LIT-08:FEE:01", label: "Professional fee — recovery of premises (retainer)", feeKind: "professional_fee", amountNaira: 1500000, incurredOn: "2025-08-20", paidOn: "2025-09-05", notes: "Agreed retainer for the possession action (demo)." },
      { seedKey: "VEGA-LIT-08:FEE:02", label: "Counsel's appearance fee — trial (20 Jan 2026)", feeKind: "appearance_fee", amountNaira: 150000, incurredOn: "2026-01-20", paidOn: "2026-02-06", notes: "Per-appearance fee (demo)." },
      { seedKey: "VEGA-LIT-08:FEE:03", label: "Counsel's appearance fee — trial (24 Nov 2026)", feeKind: "appearance_fee", amountNaira: 150000, incurredOn: "2026-11-24", notes: "Incurred; outstanding pending the February 2027 date (demo)." },
      { seedKey: "VEGA-LIT-08:FEE:04", label: "Disbursement — substituted service filing (illustrative)", feeKind: "disbursement", amountNaira: 85000, incurredOn: "2025-10-06", paidOn: "2025-10-06", notes: "Illustrative demo transaction, NOT a verified statutory registry tariff." },
      { seedKey: "VEGA-LIT-08:FEE:05", label: "Disbursement — process server (pasting + courier)", feeKind: "disbursement", amountNaira: 60000, incurredOn: "2025-11-04", paidOn: "2025-11-05", notes: "Illustrative demo transaction." },
    ],
    trust: [
      { seedKey: "VEGA-LIT-08:TRUST:01", type: "deposit", amountNaira: 1500000, description: "Client retainer received into trust — Coralview possession action (demo).", date: "2025-09-03", reference: "CVP-TR-001" },
      { seedKey: "VEGA-LIT-08:TRUST:02", type: "transfer", amountNaira: 900000, description: "Transfer to operating funds — earned per the settled professional fee invoice (demo); the balance stays in trust for pending fees and disbursements.", date: "2025-09-12", reference: "CVP-TR-002" },
      { seedKey: "VEGA-LIT-08:TRUST:03", type: "withdrawal", amountNaira: 85000, description: "Client-attributed disbursement paid out of trust — substituted service filing (illustrative demo).", date: "2025-10-06", reference: "CVP-TR-003" },
    ],
  },

  {
    seedKey: "VEGA-LIT-09",
    title: "Northstar Foods Ltd v. Meridian Haulage Ltd (DEMO)",
    suitNumber: "LD/2457/2026 (demo)",
    court: "High Court of Lagos State",
    judicialDivision: "Lagos Judicial Division",
    practiceArea: "Litigation",
    type: "Civil Litigation",
    stage: "Pleadings",
    description:
      "Recovery of a commercial supply debt and contractual damages for undelivered consignments under a haulage framework agreement. Newly filed; pleadings and case-management directions in progress. Demo matter with fictional parties.",
    client: { name: "Northstar Foods Ltd (DEMO)", email: "client.northstar@demo.vega.pp-suite.test", phone: "+2340100000022" },
    assigned: ["partner", "associate", "paralegal"],
    presidingJudge: "Hon. Justice C. B. Okafor (demo)",
    opposingCounsel: "Adeyemi, Sanni & Co. (demo)",
    sittings: [
      {
        seedKey: "VEGA-LIT-09:ENDORSEMENT:01",
        sittingDate: "2026-12-01",
        category: "order",
        purpose: "Case Management Conference",
        appearances: [`K. Okonkwo ${J}`, "No appearance for the Defendant"],
        transpired: [
          "First case management conference. The Defendant was absent and service was not yet effected on its registered address.",
          "Counsel updated the court on the state of the writ and the Statement of Claim filed with the front-loaded processes.",
        ],
        ordered: [
          "Claimant to perfect service of the originating processes on the Defendant within 7 days.",
          "Parties to exchange pleadings in accordance with the High Court of Lagos State Civil Procedure Rules directions.",
        ],
        nextAdjourned: { date: "2026-12-15", purpose: "Report on service and further directions" },
      },
      {
        seedKey: "VEGA-LIT-09:ENDORSEMENT:02",
        sittingDate: "2026-12-15",
        category: "appearance",
        purpose: "Further case management conference",
        appearances: [`K. Okonkwo ${J}`, `F. Adeyemi for the Defendant`],
        transpired: [
          "Service on the Defendant's registered address was perfected and the memorandum of appearance was filed.",
          "Defendant's counsel announced intention to contest jurisdiction and sought a short window to file the Notice of Preliminary Objection together with the Statement of Defence.",
        ],
        ordered: [
          "Defendant to file and serve its Notice of Preliminary Objection and Statement of Defence within 14 days of today.",
          "Claimant granted leave to file its Motion for Summary Judgment; the motion to be heard alongside any objection.",
        ],
        nextAdjourned: { date: "2027-01-26", purpose: "Hearing of the motion and any preliminary objection" },
      },
      {
        seedKey: "VEGA-LIT-09:ENDORSEMENT:03",
        sittingDate: "2026-12-22",
        category: "adjournment",
        purpose: "Mention (administrative)",
        appearances: [`K. Okonkwo ${J}`],
        transpired: [
          "Mention. The Defendant's processes were served on claimant's counsel on 22 December 2026; the registry confirmed the motion papers for the January date were filed on 18 December 2026.",
          "The matter was adjourned to enable the hearing bundle to be compiled.",
        ],
        nextAdjourned: { date: "2027-01-26", purpose: "Hearing — summary judgment motion" },
      },
    ],
    applications: [
      {
        seedKey: "VEGA-LIT-09:APPLICATION:01",
        party: "ours",
        applicationType: "Motion for Summary Judgment",
        description:
          "Motion for Summary Judgment under the High Court of Lagos State Civil Procedure Rules, on the ground that the Defendant has no defence to the liquidated supply debt evidenced by the acknowledged delivery notes and the framework agreement, and that the defence intended to be put up is a sham.",
        filedOn: "2026-12-18",
        returnDate: "2027-01-26",
        linkedSittingSeedKey: "VEGA-LIT-09:ENDORSEMENT:02",
        note: "Return date fixed by the court at the December 15 CMC (demo).",
      },
    ],
    orders: [
      {
        seedKey: "VEGA-LIT-09:ORDER:01",
        orderType: "Case management directions",
        description:
          "Ordered: (a) Claimant to perfect service within 7 days; (b) parties to exchange pleadings per the applicable High Court of Lagos State Civil Procedure Rules directions; (c) Defendant at liberty to file its Notice of Preliminary Objection with its Statement of Defence within 14 days.",
        madeOn: "2026-12-01",
        linkedSittingSeedKey: "VEGA-LIT-09:ENDORSEMENT:01",
        note: "Directions recorded at the first CMC (demo).",
      },
    ],
    notes: [
      {
        seedKey: "VEGA-LIT-09:NOTE:01",
        title: "Instructions received and confirmed — supply debt recovery",
        content:
          "Instructions confirmed in writing by the client's head of commercial: recover the outstanding supply debt and damages for the undelivered consignments. Framework agreement, invoices, delivery notes and the reconciliation statement assembled; the acknowledged delivery notes support summary judgment.",
        author: "partner",
        date: "2026-11-05",
      },
      {
        seedKey: "VEGA-LIT-09:NOTE:02",
        title: "Review of the framework agreement and debt ledger",
        content:
          "Reviewed the haulage framework agreement (delivery obligations, pricing schedule, dispute-escalation clause) against the debt ledger. The undelivered consignment damages flow from the failed December 2025 allocation; the liquidated debt portion is cleanly evidenced.",
        author: "associate",
        date: "2026-11-18",
      },
      {
        seedKey: "VEGA-LIT-09:NOTE:03",
        title: "Registry follow-up — service confirmation",
        content:
          "Registry confirmed the bailiff's return of service on the Defendant's registered address (filed 12 December 2026). Memorandum of appearance filed 15 December 2026. Summary judgment motion filed 18 December 2026 — hearing bundle to be compiled for the January date.",
        author: "paralegal",
        date: "2026-12-22",
      },
    ],
    tasks: [
      {
        seedKey: "VEGA-LIT-09:TASK:01",
        title: "Verify service address against CAC records",
        description: "Confirm the Defendant's registered office address against the CAC record before service of the originating processes.",
        assignee: "paralegal",
        dueDate: "2026-11-28",
        status: "done",
        priority: "high",
        doneAt: "2026-11-27",
      },
      {
        seedKey: "VEGA-LIT-09:TASK:02",
        title: "Arrange service of the originating processes",
        description: "Brief the bailiff/sheriff for service on the registered address; obtain and file the return of service.",
        assignee: "paralegal",
        dueDate: "2026-12-10",
        status: "done",
        priority: "high",
        doneAt: "2026-12-09",
        checklist: ["Bailiff briefed", "Service effected", "Return filed"],
      },
      {
        seedKey: "VEGA-LIT-09:TASK:03",
        title: "Draft the supporting affidavit for the summary judgment motion",
        description: "Affidavit exhibits: framework agreement, invoices, acknowledged delivery notes and the reconciliation statement.",
        assignee: "associate",
        dueDate: "2026-12-16",
        status: "done",
        priority: "high",
        doneAt: "2026-12-16",
      },
      {
        seedKey: "VEGA-LIT-09:TASK:04",
        title: "File the summary judgment motion and hearing bundle",
        description: "File at the Lagos Judicial Division registry and compile the hearing bundle for the 26 January 2027 date.",
        assignee: "paralegal",
        dueDate: "2027-01-12",
        status: "in-progress",
        priority: "high",
        checklist: ["Motion filed", "Bundle compiled", "Service on Defendant's counsel"],
      },
      {
        seedKey: "VEGA-LIT-09:TASK:05",
        title: "Draft reply on points of law (reserve)",
        description: "Hold a reserve reply skeleton addressing a likely jurisdictional objection so counsel can file within the court's window if the Defendant objects.",
        assignee: "associate",
        dueDate: "2027-01-19",
        status: "pending",
        priority: "medium",
      },
    ],
    extraEvents: [
      {
        seedKey: "VEGA-LIT-09:EVENT:01",
        title: "Filing deadline — hearing bundle (Northstar, demo)",
        type: "Filing Deadline",
        date: "2027-01-12",
        description: "Internal deadline: file the hearing bundle for the summary judgment motion.",
        court: "High Court of Lagos State",
      },
    ],
    documents: [
      {
        seedKey: "VEGA-LIT-09:DOCUMENT:01",
        title: "Writ of Summons (Northstar, demo)",
        documentType: "writ_of_summons",
        dateFiled: "2026-11-05",
        courtProcess: true,
        doc: {
          intro: "Writ of Summons issued out of the High Court of Lagos State, Lagos Judicial Division, claiming the outstanding supply debt and contractual damages.",
          paragraphs: [
            "The Claimant is a food manufacturing company that engaged the Defendant as its haulage contractor under a framework agreement (demo).",
            "The Defendant failed to deliver the consignments allocated in the agreed schedule and has refused to refund the prepaid freight element.",
            "The outstanding supply debt is liquidated and evidenced by acknowledged delivery notes and the parties' reconciliation statement.",
          ],
          reliefs: ["The outstanding supply debt (demo amount).", "Contractual damages for the undelivered consignments (demo amount).", "Pre-judgment interest [AUTHORITY TO BE VERIFIED].", "Costs."],
        },
      },
      {
        seedKey: "VEGA-LIT-09:DOCUMENT:02",
        title: "Statement of Claim (Northstar, demo)",
        documentType: "statement_of_claim",
        dateFiled: "2026-11-05",
        courtProcess: true,
        doc: {
          intro: "Statement of Claim particularising the framework agreement, the delivery failures and the debt computation.",
          paragraphs: [
            "The Claimant re-states the paragraphs of the Writ and pleads the framework agreement's delivery and payment terms.",
            "The Defendant's acknowledged delivery notes evidence receipt of the delivered consignments and the shortfall on the undelivered allocations.",
            "The Claimant pleads the reconciliation statement exchanged between the parties' commercial teams (demo exhibit).",
          ],
          exhibitRefs: ["Exhibit N1 — Framework agreement (demo)", "Exhibit N2 — Invoices and delivery notes (demo)", "Exhibit N3 — Reconciliation statement (demo)"],
        },
      },
      {
        seedKey: "VEGA-LIT-09:DOCUMENT:03",
        title: "Motion for Summary Judgment + Supporting Affidavit (Northstar, demo)",
        documentType: "motion_on_notice",
        dateFiled: "2026-12-18",
        courtProcess: true,
        doc: {
          intro: "Motion for Summary Judgment on the liquidated debt claim, supported by a sworn affidavit exhibiting the debt documents.",
          paragraphs: [
            "The claim is for a liquidated money demand evidenced by the Defendant's own acknowledged delivery notes.",
            "The Defendant has indicated a jurisdictional objection but has not disclosed any triable defence on the debt itself.",
          ],
          affidavitParagraphs: [
            "That I am the client's head of commercial and swear to the exhibits annexed from the company's records.",
            "That the reconciliation statement was exchanged with the Defendant without reservation on the debt figure.",
          ],
          grounds: ["The Defendant has no defence to the claim on the documents.", "The intended defence is a sham."],
        },
      },
      {
        seedKey: "VEGA-LIT-09:DOCUMENT:04",
        title: "Exhibit Index — Debt documents (Northstar, demo)",
        documentType: "list_of_documents",
        dateFiled: "2026-12-18",
        doc: {
          intro: "Index of the exhibits relied on for the summary judgment motion.",
          paragraphs: ["The index tracks the framework agreement, the invoice set, the delivery notes and the reconciliation statement."],
          exhibitRefs: ["N1 — Framework agreement", "N2 — Invoices", "N3 — Delivery notes (acknowledged)", "N4 — Reconciliation statement"],
        },
      },
    ],
    fees: [
      { seedKey: "VEGA-LIT-09:FEE:01", label: "Professional fee — first milestone (writ + pleadings)", feeKind: "professional_fee", amountNaira: 1200000, incurredOn: "2026-11-10", paidOn: "2026-11-25", notes: "Milestone billing per the engagement letter (demo)." },
      { seedKey: "VEGA-LIT-09:FEE:02", label: "Professional fee — summary judgment application", feeKind: "professional_fee", amountNaira: 600000, incurredOn: "2026-12-18", notes: "Incurred; outstanding until the motion is decided (demo)." },
      { seedKey: "VEGA-LIT-09:FEE:03", label: "Disbursement — filing fees, originating processes (illustrative)", feeKind: "disbursement", amountNaira: 310000, incurredOn: "2026-11-05", paidOn: "2026-11-05", notes: "Illustrative demo transaction, NOT a verified statutory court tariff." },
      { seedKey: "VEGA-LIT-09:FEE:04", label: "Disbursement — bailiff service (illustrative)", feeKind: "disbursement", amountNaira: 75000, incurredOn: "2026-12-09", paidOn: "2026-12-10", notes: "Illustrative demo transaction." },
    ],
    trust: [
      { seedKey: "VEGA-LIT-09:TRUST:01", type: "deposit", amountNaira: 2500000, description: "Client funds received into trust for fees and disbursements — Northstar debt recovery (demo).", date: "2026-11-06", reference: "NSF-TR-001" },
      { seedKey: "VEGA-LIT-09:TRUST:02", type: "transfer", amountNaira: 1550000, description: "Transfer to operating funds — settled first-milestone fee invoice + paid disbursements (demo).", date: "2026-11-28", reference: "NSF-TR-002" },
      { seedKey: "VEGA-LIT-09:TRUST:03", type: "withdrawal", amountNaira: 75000, description: "Client-attributed disbursement paid from trust — bailiff service (illustrative demo).", date: "2026-12-10", reference: "NSF-TR-003" },
    ],
  },

  {
    seedKey: "VEGA-LIT-10",
    title: "Kora Engineering Ltd v. Meridian Commercial Bank Plc (DEMO)",
    suitNumber: "FCT/HC/CV/1183/2025 (demo)",
    court: "High Court of the Federal Capital Territory",
    judicialDivision: "Abuja Judicial Division",
    practiceArea: "Litigation",
    type: "Civil Litigation",
    stage: "Interlocutory",
    description:
      "Loan facility, guarantees and disputed repayment accounting. Amendment granted; discovery completed under a compliance order; further addresses fixed. Demo matter with fictional parties.",
    client: { name: "Kora Engineering Ltd (DEMO)", email: "client.kora@demo.vega.pp-suite.test", phone: "+2340100000023" },
    assigned: ["partner", "associate", "paralegal"],
    presidingJudge: "Hon. Justice M. H. Danjuma (demo)",
    opposingCounsel: "Bello, Okoye & Associates (demo)",
    sittings: [
      {
        seedKey: "VEGA-LIT-10:ENDORSEMENT:01",
        sittingDate: "2025-09-10",
        category: "appearance",
        purpose: "Mention",
        appearances: [`A. Ogunleye ${J}`, `D. Bello for the Defendant`],
        transpired: [
          "Both counsel announced appearance. The Defendant confirmed its Statement of Defence and Counterclaim were filed and served on 2 September 2025.",
        ],
        ordered: ["Claimant's application to amend the Statement of Claim to be filed within 14 days and heard on the next date."],
        nextAdjourned: { date: "2025-11-05", purpose: "Hearing of the amendment application" },
      },
      {
        seedKey: "VEGA-LIT-10:ENDORSEMENT:02",
        sittingDate: "2025-11-05",
        category: "appearance",
        purpose: "Motion day",
        appearances: [`A. Ogunleye ${J}`, `D. Bello for the Defendant`],
        transpired: [
          "The Claimant's motion to amend the Statement of Claim (to plead the disputed repayment accounting) was argued; the Defendant opposed on prejudice grounds.",
          "Ruling reserved to a date to be communicated.",
        ],
        nextAdjourned: { date: "2025-11-26", purpose: "Ruling on the amendment application" },
      },
      {
        seedKey: "VEGA-LIT-10:ENDORSEMENT:03",
        sittingDate: "2025-11-26",
        category: "ruling",
        purpose: "Ruling",
        appearances: [`A. Ogunleye ${J}`, `D. Bello for the Defendant`],
        transpired: [
          "Ruling delivered: the amendment was GRANTED. The court held the proposed amendment arose from the same transaction and caused no irreparable prejudice; the Defendant was given corresponding leave to amend its defence.",
        ],
        ordered: ["Amended Statement of Claim to be filed and served within 14 days; Defendant to amend within 14 days of service."],
        costs: "Costs of ₦100,000 (demo illustrative) in favour of the Claimant.",
        nextAdjourned: { date: "2026-03-17", purpose: "Case management conference" },
      },
      {
        seedKey: "VEGA-LIT-10:ENDORSEMENT:04",
        sittingDate: "2026-03-17",
        category: "order",
        purpose: "Case management conference",
        appearances: [`K. Okonkwo ${J}`, `D. Bello for the Defendant`],
        transpired: [
          "CMC on pleadings closure and discovery. Both sides confirmed the amended pleadings were on file.",
          "The court took directions on mutual disclosure of the facility account documents and the repayment computation.",
        ],
        ordered: [
          "Mutual lists of documents to be filed and exchanged within 21 days of today; inspection to follow within 7 days of the lists.",
        ],
        nextAdjourned: { date: "2026-12-18", purpose: "Report on discovery and further directions" },
      },
      {
        seedKey: "VEGA-LIT-10:ENDORSEMENT:05",
        sittingDate: "2026-12-18",
        category: "further_address",
        purpose: "Directions on final addresses timetable",
        appearances: [`K. Okonkwo ${J}`, `D. Bello for the Defendant`],
        transpired: [
          "Discovery was completed in April 2026 per the compliance order. The court fixed the timetable for exchange of final written addresses on the pleaded accounting disputes.",
        ],
        ordered: ["Claimant's final written address to be filed and served within 30 days of today; Defendant's reply to follow per the rules."],
        nextAdjourned: { date: "2027-03-09", purpose: "Adoption of written addresses" },
      },
    ],
    applications: [
      {
        seedKey: "VEGA-LIT-10:APPLICATION:01",
        party: "ours",
        applicationType: "Motion on Notice — leave to amend the Statement of Claim",
        description:
          "Motion for leave to amend the Statement of Claim to plead the disputed repayment accounting (wrongful debits and uncredited repayments on the facility account), on the ground that the accounting analysis emerged from the Defendant's own statements disclosed pre-action.",
        filedOn: "2025-10-14",
        returnDate: "2025-11-05",
        linkedSittingSeedKey: "VEGA-LIT-10:ENDORSEMENT:02",
        decided: { on: "2025-11-26", outcome: "Granted. Amendment allowed with corresponding leave to the Defendant (demo ruling)." },
        note: "Heard 5 November 2025; ruling reserved and delivered 26 November 2025.",
      },
      {
        seedKey: "VEGA-LIT-10:APPLICATION:02",
        party: "opposing",
        applicationType: "Notice of Preliminary Objection — jurisdiction",
        description:
          "Defendant's preliminary objection contending that the claim in its amended form raises a banker-customer special relationship that ought to have been initiated by originating summons, and that the court lacks jurisdiction over the guarantee claims as framed.",
        filedOn: "2026-01-22",
        returnDate: "2026-04-14",
        decided: { on: "2026-04-14", outcome: "Dismissed. The court held the writ properly initiated the claims; costs of ₦150,000 (demo) against the Defendant (demo ruling)." },
        note: "Argued with the CMC timetable; recorded on the 14 April 2026 ruling date.",
      },
    ],
    orders: [
      {
        seedKey: "VEGA-LIT-10:ORDER:01",
        orderType: "Order granting amendment",
        description:
          "Ordered: the Claimant's amendment of the Statement of Claim is granted; amended processes to be filed and served within 14 days; the Defendant has corresponding leave to amend its defence within 14 days of service.",
        madeOn: "2025-11-26",
        linkedSittingSeedKey: "VEGA-LIT-10:ENDORSEMENT:03",
        deadline: { date: "2025-12-10", source: "verbatim", windowDays: 14, counting: "days" },
        compliedOn: "2025-12-09",
      },
      {
        seedKey: "VEGA-LIT-10:ORDER:02",
        orderType: "Discovery compliance order",
        description:
          "Ordered: mutual lists of documents to be filed and exchanged within 21 days of 17 March 2026, with inspection within 7 days of the lists. Compliance with this order is a condition for the further hearing timetable.",
        madeOn: "2026-03-17",
        linkedSittingSeedKey: "VEGA-LIT-10:ENDORSEMENT:04",
        deadline: { date: "2026-04-07", source: "verbatim", windowDays: 21, counting: "days" },
        compliedOn: "2026-04-02",
      },
      {
        seedKey: "VEGA-LIT-10:ORDER:03",
        orderType: "Further addresses order",
        description:
          "Ordered: the Claimant's final written address to be filed and served within 30 days of 18 December 2026; the Defendant's address to follow within the period allowed by the rules; adoption on 9 March 2027.",
        madeOn: "2026-12-18",
        linkedSittingSeedKey: "VEGA-LIT-10:ENDORSEMENT:05",
        deadline: { date: "2027-01-17", source: "verbatim", windowDays: 30, counting: "days" },
      },
    ],
    notes: [
      {
        seedKey: "VEGA-LIT-10:NOTE:01",
        title: "Strategy note — scope of the repayment-accounting amendment",
        content:
          "The amendment confines the accounting dispute to the two facility accounts pleaded; we deliberately do NOT reopen the guarantee sums, which are documented and hard for the bank to displace. The amended pleading keeps the quantum computation annexed as a schedule so the Defendant's own statements remain the anchor.",
        author: "associate",
        date: "2025-10-10",
      },
      {
        seedKey: "VEGA-LIT-10:NOTE:02",
        title: "Conference with the client's CFO — statement reconciliation",
        content:
          "Walked the CFO through the debit/credit reconciliation annexed to the amended claim. Confirmed the two wrongful-debit entries and the uncredited repayment of March 2024 (demo). The bank's statements support our computation without adjustment.",
        author: "partner",
        date: "2025-12-15",
      },
      {
        seedKey: "VEGA-LIT-10:NOTE:03",
        title: "Review of the Defendant's counterclaim and address",
        content:
          "The counterclaim re-asserts the guarantee. Its Achilles heel is the variation of the facility terms in 2024 without the guarantor's written consent (demo). The final address will lead with the variation point.",
        author: "associate",
        date: "2026-12-20",
      },
    ],
    tasks: [
      {
        seedKey: "VEGA-LIT-10:TASK:01",
        title: "File the amended Statement of Claim",
        description: "File and serve the amended pleading per the ruling (14-day window from 26 November 2025).",
        assignee: "paralegal",
        dueDate: "2025-12-09",
        status: "done",
        priority: "high",
        doneAt: "2025-12-09",
      },
      {
        seedKey: "VEGA-LIT-10:TASK:02",
        title: "Exchange mutual lists of documents",
        description: "Compile the claimant's list (facility agreements, statements, repayment computation) and serve within the 21-day compliance window.",
        assignee: "paralegal",
        dueDate: "2026-04-07",
        status: "done",
        priority: "high",
        doneAt: "2026-04-02",
        checklist: ["List compiled", "Filed and served", "Inspection concluded"],
      },
      {
        seedKey: "VEGA-LIT-10:TASK:03",
        title: "Compile the bank-statement exhibit bundle",
        description: "Paginate the disclosed statements into the trial exhibit bundle for the accounting dispute.",
        assignee: "paralegal",
        dueDate: "2027-01-15",
        status: "in-progress",
        priority: "medium",
      },
      {
        seedKey: "VEGA-LIT-10:TASK:04",
        title: "Draft the Claimant's final written address",
        description: "Address the disputed repayment accounting and the guarantee-variation point; authorities to be verified against the firm's legal corpus before filing.",
        assignee: "associate",
        dueDate: "2027-01-12",
        status: "in-progress",
        priority: "high",
        checklist: ["Facts section drafted", "Authorities verified", "Serve on defendant's counsel"],
      },
      {
        seedKey: "VEGA-LIT-10:TASK:05",
        title: "Prepare counsel's oral argument note",
        description: "Adoption-day argument note for 9 March 2027: lead with the accounting computation, hold the variation point for reply.",
        assignee: "partner",
        dueDate: "2027-03-02",
        status: "pending",
        priority: "medium",
      },
    ],
    extraEvents: [
      {
        seedKey: "VEGA-LIT-10:EVENT:01",
        title: "Compliance deadline — claimant's final address (Kora, demo)",
        type: "Filing Deadline",
        date: "2027-01-17",
        description: "Court-ordered deadline for filing and serving the Claimant's final written address.",
        court: "High Court of the Federal Capital Territory",
      },
    ],
    documents: [
      {
        seedKey: "VEGA-LIT-10:DOCUMENT:01",
        title: "Amended Statement of Claim (Kora, demo)",
        documentType: "statement_of_claim",
        dateFiled: "2025-12-09",
        courtProcess: true,
        doc: {
          intro: "Amended Statement of Claim filed pursuant to the ruling of 26 November 2025, pleading the disputed repayment accounting.",
          paragraphs: [
            "The Claimant re-states the original paragraphs and adds the accounting schedule (Annexure A, demo).",
            "The facility account was debited twice for the same insurance premium in January 2024 (demo).",
            "The Claimant's repayment of March 2024 was not credited to the term-loan account.",
          ],
          exhibitRefs: ["Annexure A — Repayment computation (demo)", "Annexure B — Facility statements (demo)"],
        },
      },
      {
        seedKey: "VEGA-LIT-10:DOCUMENT:02",
        title: "Statement of Defence and Counterclaim (Kora, demo)",
        documentType: "statement_of_defence_and_counterclaim",
        dateFiled: "2026-01-30",
        courtProcess: true,
        doc: {
          intro: "The Defendant's amended defence and counterclaim asserting the personal guarantee of the company's managing director.",
          paragraphs: [
            "The Defendant admits the facility but denies the wrongful-debit allegations and relies on the guarantee.",
            "The counterclaim claims the guaranteed sum as at the default date (demo amount).",
          ],
        },
      },
      {
        seedKey: "VEGA-LIT-10:DOCUMENT:03",
        title: "Motion on Notice — leave to amend (Kora, demo)",
        documentType: "motion_on_notice",
        dateFiled: "2025-10-14",
        courtProcess: true,
        doc: {
          intro: "Motion for leave to amend the Statement of Claim to plead the repayment-accounting dispute.",
          paragraphs: ["The proposed amendment arises from the same transaction and the bank's own disclosed statements."],
          grounds: ["The amendment is necessary for the determination of the real question between the parties [AUTHORITY TO BE VERIFIED]."],
        },
      },
      {
        seedKey: "VEGA-LIT-10:DOCUMENT:04",
        title: "List of Documents — Claimant's disclosure (Kora, demo)",
        documentType: "list_of_documents",
        dateFiled: "2026-04-02",
        doc: {
          intro: "Claimant's list of documents filed in compliance with the 17 March 2026 order.",
          paragraphs: ["The list itemises the facility documents, statements and the reconciliation schedule disclosed for inspection."],
          exhibitRefs: ["Item 1–14 — Facility and statement documents (demo)"],
        },
      },
    ],
    fees: [
      { seedKey: "VEGA-LIT-10:FEE:01", label: "Professional fee — pleading and amendment phase", feeKind: "professional_fee", amountNaira: 2000000, incurredOn: "2025-10-01", paidOn: "2025-11-15", notes: "Phase billing per the engagement letter (demo)." },
      { seedKey: "VEGA-LIT-10:FEE:02", label: "Professional fee — trial phase (addresses)", feeKind: "professional_fee", amountNaira: 1500000, incurredOn: "2026-12-20", notes: "Incurred; outstanding until adoption (demo)." },
      { seedKey: "VEGA-LIT-10:FEE:03", label: "Counsel's appearance fee — 17 Mar 2026 CMC", feeKind: "appearance_fee", amountNaira: 250000, incurredOn: "2026-03-17", paidOn: "2026-04-10", notes: "Per-appearance fee (demo)." },
      { seedKey: "VEGA-LIT-10:FEE:04", label: "Counsel's appearance fee — 18 Dec 2026 directions", feeKind: "appearance_fee", amountNaira: 250000, incurredOn: "2026-12-18", notes: "Incurred; outstanding (demo)." },
      { seedKey: "VEGA-LIT-10:FEE:05", label: "Disbursement — certified true copies of bank statements (illustrative)", feeKind: "disbursement", amountNaira: 120000, incurredOn: "2026-04-05", paidOn: "2026-04-08", notes: "Illustrative demo transaction, NOT a verified statutory tariff." },
    ],
    trust: [
      { seedKey: "VEGA-LIT-10:TRUST:01", type: "deposit", amountNaira: 4200000, description: "Client funds received into trust — Kora facility dispute (demo).", date: "2025-09-25", reference: "KOR-TR-001" },
      { seedKey: "VEGA-LIT-10:TRUST:02", type: "transfer", amountNaira: 2370000, description: "Transfer to operating funds — settled phase-1 fee invoice and reimbursed disbursements (demo).", date: "2025-11-20", reference: "KOR-TR-002" },
      { seedKey: "VEGA-LIT-10:TRUST:03", type: "withdrawal", amountNaira: 120000, description: "Client-attributed disbursement from trust — certified copies (illustrative demo).", date: "2026-04-08", reference: "KOR-TR-003" },
    ],
  },

  {
    seedKey: "VEGA-LIT-11",
    title: "Eastbridge Holdings Ltd v. Nwosu & Ors (DEMO)",
    suitNumber: "LD/8891/2025 (demo)",
    court: "High Court of Lagos State",
    judicialDivision: "Lagos Judicial Division",
    practiceArea: "Litigation",
    type: "Civil Litigation",
    stage: "Pre-Trial",
    description:
      "CONFIDENTIAL shareholder-rights and board-control dispute: contested EGM resolutions, register of members and corporate records. Interim injunction maintaining the status quo in force; trial scheduled. RESTRICTED matter — visible only to assigned counsel (partner + associate), server-enforced via matterVisibility. Demo matter with fictional parties.",
    client: { name: "Eastbridge Holdings Ltd (DEMO)", email: "client.eastbridge@demo.vega.pp-suite.test", phone: "+2340100000024" },
    assigned: ["partner", "associate"],
    isPrivate: true,
    presidingJudge: "Hon. Justice F. A. Salami (demo)",
    opposingCounsel: "Nwosu, Eze & Co. (demo)",
    sittings: [
      {
        seedKey: "VEGA-LIT-11:ENDORSEMENT:01",
        sittingDate: "2025-07-08",
        category: "appearance",
        purpose: "Motion ex parte",
        appearances: [`A. Ogunleye ${J}`, `C. Nwosu for the Defendants (with notice)`],
        transpired: [
          "The Claimant's ex parte motion for interim injunctive relief was moved; the Defendants, though on notice of the listing, sought an adjournment to respond.",
          "The court heard counsel on the balance of convenience and reserved a ruling to 10 July 2025.",
        ],
        nextAdjourned: { date: "2025-07-10", purpose: "Ruling on the interim relief" },
      },
      {
        seedKey: "VEGA-LIT-11:ENDORSEMENT:02",
        sittingDate: "2025-07-10",
        category: "ruling",
        purpose: "Ruling — interim relief",
        appearances: [`A. Ogunleye ${J}`, `C. Nwosu for the Defendants`],
        transpired: [
          "Ruling delivered: INTERIM INJUNCTION granted maintaining the status quo as at 30 June 2025 in respect of the board composition, the register of members and the corporate bank mandates, pending the hearing of the substantive motion.",
        ],
        ordered: ["Status quo maintained; the substantive motion on notice to be heard within 14 days."],
        nextAdjourned: { date: "2025-09-30", purpose: "Hearing of the substantive motion" },
      },
      {
        seedKey: "VEGA-LIT-11:ENDORSEMENT:03",
        sittingDate: "2025-09-30",
        category: "appearance",
        purpose: "Motion day",
        appearances: [`A. Ogunleye ${J}`, `C. Nwosu for the Defendants`],
        transpired: [
          "The Defendants' motion to discharge/vary the interim injunction was argued on the papers and briefly in court; the court reserved its ruling.",
        ],
        nextAdjourned: { date: "2025-10-21", purpose: "Ruling on the discharge motion" },
      },
      {
        seedKey: "VEGA-LIT-11:ENDORSEMENT:04",
        sittingDate: "2025-10-21",
        category: "costs",
        purpose: "Ruling — discharge motion",
        appearances: [`A. Ogunleye ${J}`, `C. Nwosu for the Defendants`],
        transpired: [
          "Ruling delivered: the Defendants' motion to discharge the interim injunction was DISMISSED. The court affirmed the status quo order and awarded costs against the Defendants.",
        ],
        ordered: ["The interim injunction remains in force pending trial."],
        costs: "Costs of ₦500,000 (demo illustrative) awarded in favour of the Claimant against the Defendants jointly and severally.",
        nextAdjourned: { date: "2026-11-26", purpose: "Pre-trial conference and scheduling" },
      },
      {
        seedKey: "VEGA-LIT-11:ENDORSEMENT:05",
        sittingDate: "2026-11-26",
        category: "order",
        purpose: "Pre-trial conference",
        appearances: [`A. Ogunleye ${J}`, `C. Nwosu for the Defendants`],
        transpired: [
          "Pre-trial conference concluded. The court scheduled the substantive trial and directed the exchange of witness lists and statements.",
        ],
        ordered: ["Witness lists to be filed and exchanged within 14 days of today; witness statements front-loaded before trial."],
        nextAdjourned: { date: "2027-02-24", purpose: "Trial" },
      },
    ],
    applications: [
      {
        seedKey: "VEGA-LIT-11:APPLICATION:01",
        party: "ours",
        applicationType: "Motion ex parte — interim injunction",
        description:
          "Motion ex parte seeking an interim injunction maintaining the status quo as at 30 June 2025 in respect of the board composition, the register of members and the corporate bank mandates, pending the hearing of the substantive motion, on the ground that the contested EGM resolutions would render the claimed reliefs nugatory.",
        filedOn: "2025-07-04",
        returnDate: "2025-07-08",
        linkedSittingSeedKey: "VEGA-LIT-11:ENDORSEMENT:01",
        decided: { on: "2025-07-10", outcome: "Granted. Interim injunction maintaining the status quo issued pending the substantive motion (demo ruling)." },
        note: "Moved 8 July 2025; ruling delivered 10 July 2025.",
      },
      {
        seedKey: "VEGA-LIT-11:APPLICATION:02",
        party: "opposing",
        applicationType: "Motion on Notice — discharge/vary injunction",
        description:
          "Defendants' motion seeking the discharge or variation of the interim injunction, contending non-disclosure of material facts and that the status quo order freezes lawful corporate action.",
        filedOn: "2025-08-25",
        returnDate: "2025-09-30",
        linkedSittingSeedKey: "VEGA-LIT-11:ENDORSEMENT:03",
        decided: { on: "2025-10-21", outcome: "Dismissed with ₦500,000 (demo) costs against the Defendants (demo ruling)." },
        note: "Ruling reserved from 30 September 2025 and delivered 21 October 2025.",
      },
    ],
    orders: [
      {
        seedKey: "VEGA-LIT-11:ORDER:01",
        orderType: "Interim injunction",
        description:
          "Ordered: an order of interim injunction maintaining the status quo as at 30 June 2025 in respect of (a) the composition of the board of directors, (b) the register of members, and (c) the corporate bank mandates, pending the hearing and determination of the substantive motion; the injunction to remain in force pending trial.",
        madeOn: "2025-07-10",
        linkedSittingSeedKey: "VEGA-LIT-11:ENDORSEMENT:02",
        note: "No compliance deadline tracked — the order operates until vacated or until judgment.",
      },
      {
        seedKey: "VEGA-LIT-11:ORDER:02",
        orderType: "Costs order",
        description:
          "Ordered: the Defendants to pay the Claimant's costs of the discharge motion assessed at ₦500,000 (demo illustrative) jointly and severally within 14 days.",
        madeOn: "2025-10-21",
        linkedSittingSeedKey: "VEGA-LIT-11:ENDORSEMENT:04",
        deadline: { date: "2025-11-04", source: "verbatim", windowDays: 14, counting: "days" },
        compliedOn: "2025-11-04",
      },
      {
        seedKey: "VEGA-LIT-11:ORDER:03",
        orderType: "Pre-trial directions",
        description:
          "Ordered: witness lists to be filed and exchanged within 14 days of 26 November 2026; witness statements front-loaded; trial fixed for 24 February 2027.",
        madeOn: "2026-11-26",
        linkedSittingSeedKey: "VEGA-LIT-11:ENDORSEMENT:05",
        deadline: { date: "2026-12-10", source: "verbatim", windowDays: 14, counting: "days" },
        compliedOn: "2026-12-09",
      },
    ],
    notes: [
      {
        seedKey: "VEGA-LIT-11:NOTE:01",
        title: "PRIVILEGED — strategy memorandum: settlement authority and posture",
        content:
          "PRIVILEGED & CONFIDENTIAL — internal counsel work product (restricted matter). Settlement authority: the chairman may accept a buy-out of the 2nd defendant's shareholding at the independently valued range only if the register of members is corrected first; without the register correction, no deal. Trial posture: lead with the CAC-certified resolutions and the company secretary's minutes; keep the chairman's side letters out of the trial bundle unless the register becomes contentious. This memorandum is filed on the restricted matter deliberately — it must never surface for the paralegal.",
        author: "partner",
        date: "2025-08-12",
      },
      {
        seedKey: "VEGA-LIT-11:NOTE:02",
        title: "Conference with the chairman — EGM record",
        content:
          "Conference with the client's chairman and company secretary. The contested EGM of 28 June 2025 (demo) was convened with the requisite notice; the minutes and attendance register are intact. The 2nd defendant's parallel 'resolutions' were never lodged with the CAC.",
        author: "partner",
        date: "2025-07-01",
      },
      {
        seedKey: "VEGA-LIT-11:NOTE:03",
        title: "Review of the Defendants' affidavit evidence",
        content:
          "Reviewed the discharge-motion affidavits: the non-disclosure allegation rests on the ex parte bundle's indexing, not on any omitted fact material to the balance of convenience. The ruling dismissed the motion; the point is now academic but should be pre-empted in the trial brief.",
        author: "associate",
        date: "2025-10-01",
      },
    ],
    tasks: [
      {
        seedKey: "VEGA-LIT-11:TASK:01",
        title: "Compile the trial bundle of board resolutions and minutes",
        description: "CAC-certified resolutions, EGM minutes and the attendance register, paginated for the February 2027 trial. RESTRICTED — no unassigned access.",
        assignee: "associate",
        dueDate: "2027-01-29",
        status: "in-progress",
        priority: "high",
        checklist: ["CAC certificates obtained", "Minutes tabbed", "Register of members extract"],
      },
      {
        seedKey: "VEGA-LIT-11:TASK:02",
        title: "Witness preparation — chairman (CW1)",
        description: "Prepare the chairman on the EGM convening, the register correction demand and the bank-mandate changes.",
        assignee: "partner",
        dueDate: "2027-02-10",
        status: "pending",
        priority: "high",
      },
      {
        seedKey: "VEGA-LIT-11:TASK:03",
        title: "Draft the trial brief",
        description: "Trial brief covering the register of members, the EGM validity and the mandate changes; authorities to be verified before filing.",
        assignee: "associate",
        dueDate: "2027-02-12",
        status: "in-progress",
        priority: "high",
      },
      {
        seedKey: "VEGA-LIT-11:TASK:04",
        title: "CAC registry searches — parallel filings check",
        description: "Certified searches to confirm no competing post-junction filings were lodged by the defendants' faction.",
        assignee: "associate",
        dueDate: "2025-09-15",
        status: "done",
        priority: "medium",
        doneAt: "2025-09-12",
      },
    ],
    extraEvents: [
      {
        seedKey: "VEGA-LIT-11:EVENT:01",
        title: "Trial — Eastbridge v. Nwosu & Ors (demo)",
        type: "Trial",
        date: "2027-02-24",
        description: "Substantive trial per the pre-trial conference scheduling.",
        court: "High Court of Lagos State",
      },
    ],
    documents: [
      {
        seedKey: "VEGA-LIT-11:DOCUMENT:01",
        title: "Writ of Summons & Statement of Claim (Eastbridge, demo)",
        documentType: "writ_of_summons",
        dateFiled: "2025-06-30",
        courtProcess: true,
        doc: {
          intro: "Writ and Statement of Claim in the shareholder-rights and board-control dispute, claiming declaratory and injunctive reliefs over the register of members and the contested EGM resolutions.",
          paragraphs: [
            "The Claimant pleads the shareholding structure and the register of members as at 30 June 2025 (demo).",
            "The contested EGM resolutions of 28 June 2025 were not validly passed and were never lodged with the CAC.",
            "The defendants' faction altered the bank mandates without a valid board resolution.",
          ],
          reliefs: [
            "A declaration that the 28 June 2025 resolutions are of no effect.",
            "An order correcting the register of members.",
            "An injunction restraining reliance on the contested resolutions.",
            "Costs.",
          ],
        },
      },
      {
        seedKey: "VEGA-LIT-11:DOCUMENT:02",
        title: "Motion ex parte + Supporting Affidavit (Eastbridge, demo)",
        documentType: "motion_ex_parte",
        dateFiled: "2025-07-04",
        courtProcess: true,
        doc: {
          intro: "Ex parte motion for interim injunctive relief maintaining the status quo pending the substantive motion.",
          paragraphs: ["Urgency arises because the mandate changes were scheduled to take effect on 7 July 2025 (demo)."],
          affidavitParagraphs: [
            "That I am the company secretary and swear to the minutes and register extracts annexed.",
            "That the contested resolutions were never lodged with the Corporate Affairs Commission.",
          ],
        },
      },
      {
        seedKey: "VEGA-LIT-11:DOCUMENT:03",
        title: "Ruling — interim injunction (Eastbridge, demo)",
        documentType: "written_address",
        dateFiled: "2025-07-10",
        courtProcess: true,
        doc: {
          intro: "Ruling of the court granting the interim injunction maintaining the status quo (10 July 2025).",
          paragraphs: [
            "The court found a serious question to be tried on the register of members and the mandate changes.",
            "The balance of convenience favours maintaining the status quo pending the substantive determination.",
          ],
        },
      },
      {
        seedKey: "VEGA-LIT-11:DOCUMENT:04",
        title: "List of Witnesses (Eastbridge, demo)",
        documentType: "list_of_witnesses",
        dateFiled: "2026-12-09",
        doc: {
          intro: "Claimant's witness list filed per the pre-trial directions.",
          paragraphs: ["The list names the chairman (CW1) and the company secretary (CW2) with a one-line summary of each testimony."],
          exhibitRefs: ["CW1 — Chairman (EGM convening and register)", "CW2 — Company secretary (minutes and filings)"],
        },
      },
      {
        seedKey: "VEGA-LIT-11:DOCUMENT:05",
        title: "Witness Statement on Oath — CW1 (Eastbridge, demo)",
        documentType: "witness_statement_on_oath",
        dateFiled: "2026-12-15",
        courtProcess: true,
        doc: {
          intro: "Statement on oath of the Claimant's chairman, front-loaded for the trial.",
          paragraphs: [
            "I chair the board and presided at the EGM of 28 June 2025 (demo).",
            "The contested resolutions were neither voted on in the form circulated nor lodged with the CAC.",
            "The bank mandates were altered without a valid resolution; the bank's own records show the change instruction.",
          ],
          exhibitRefs: ["Exhibit E1 — CAC-certified resolutions (demo)", "Exhibit E2 — EGM minutes and attendance (demo)"],
        },
      },
    ],
    fees: [
      { seedKey: "VEGA-LIT-11:FEE:01", label: "Professional fee — injunction and pleadings phase", feeKind: "professional_fee", amountNaira: 3000000, incurredOn: "2025-07-05", paidOn: "2025-08-20", notes: "Phase billing (demo)." },
      { seedKey: "VEGA-LIT-11:FEE:02", label: "Professional fee — pre-trial and trial phase", feeKind: "professional_fee", amountNaira: 3500000, incurredOn: "2026-12-01", notes: "Incurred; outstanding until trial conclusion (demo)." },
      { seedKey: "VEGA-LIT-11:FEE:03", label: "Counsel's fee — ex parte motion and ruling", feeKind: "appearance_fee", amountNaira: 750000, incurredOn: "2025-07-08", paidOn: "2025-07-25", notes: "Motion drafting + appearance (demo)." },
      { seedKey: "VEGA-LIT-11:FEE:04", label: "Counsel's appearance fee — discharge motion (30 Sep 2025)", feeKind: "appearance_fee", amountNaira: 300000, incurredOn: "2025-09-30", paidOn: "2025-10-10", notes: "Per-appearance fee (demo)." },
      { seedKey: "VEGA-LIT-11:FEE:05", label: "Disbursement — CAC certified searches (illustrative)", feeKind: "disbursement", amountNaira: 180000, incurredOn: "2025-09-12", paidOn: "2025-09-12", notes: "Illustrative demo transaction, NOT a verified statutory tariff." },
    ],
    trust: [
      { seedKey: "VEGA-LIT-11:TRUST:01", type: "deposit", amountNaira: 7800000, description: "Client funds received into trust — Eastbridge board-control dispute (demo). RESTRICTED matter ledger.", date: "2025-07-03", reference: "EBH-TR-001" },
      { seedKey: "VEGA-LIT-11:TRUST:02", type: "withdrawal", amountNaira: 180000, description: "Client-attributed disbursement from trust — CAC certified searches (illustrative demo).", date: "2025-09-12", reference: "EBH-TR-002" },
      { seedKey: "VEGA-LIT-11:TRUST:03", type: "transfer", amountNaira: 4050000, description: "Transfer to operating funds — earned per the settled phase-1 invoice and the costs award received for the client (demo).", date: "2025-11-10", reference: "EBH-TR-003" },
    ],
  },

  {
    seedKey: "VEGA-LIT-12",
    title: "Daramola v. Coastal Freight Services Ltd (DEMO)",
    suitNumber: "FCT/HC/CV/2201/2025 (demo)",
    court: "High Court of the Federal Capital Territory",
    judicialDivision: "Abuja Judicial Division",
    practiceArea: "Litigation",
    type: "Employment & Labor",
    stage: "Judgment",
    description:
      "Wrongful termination, unpaid employment benefits and damages. Evidence closed; final written addresses adopted; judgment pending. Demo matter with fictional parties.",
    client: { name: "Mrs. Halima Daramola (DEMO)", email: "client.daramola@demo.vega.pp-suite.test", phone: "+2340100000025" },
    assigned: ["partner", "associate", "paralegal"],
    presidingJudge: "Hon. Justice G. E. Ekanem (demo)",
    opposingCounsel: "Maritime Counsel LLP (demo)",
    sittings: [
      {
        seedKey: "VEGA-LIT-12:ENDORSEMENT:01",
        sittingDate: "2025-10-14",
        category: "appearance",
        purpose: "Hearing",
        appearances: [`K. Okonkwo for the Claimant`, `B. Umeh for the Defendant`],
        transpired: [
          "First hearing date. The Defendant sought an adjournment to file its defence; the court granted a short adjournment with a warning on further delays.",
        ],
        nextAdjourned: { date: "2026-02-11", purpose: "Trial" },
      },
      {
        seedKey: "VEGA-LIT-12:ENDORSEMENT:02",
        sittingDate: "2026-02-11",
        category: "appearance",
        purpose: "Trial",
        appearances: [`K. Okonkwo for the Claimant`, `B. Umeh for the Defendant`],
        transpired: [
          "Claimant's trial opened. CW1 (the Claimant, demo) testified, adopted her statement on oath and tendered the employment letter, the termination letter and the unpaid-benefits schedule, admitted and marked Exhibits D1–D3 (demo exhibits).",
        ],
        nextAdjourned: { date: "2026-05-20", purpose: "Defence evidence" },
      },
      {
        seedKey: "VEGA-LIT-12:ENDORSEMENT:03",
        sittingDate: "2026-05-20",
        category: "appearance",
        purpose: "Trial (defence)",
        appearances: [`K. Okonkwo for the Claimant`, `B. Umeh for the Defendant`],
        transpired: [
          "DW1 (the Defendant's head of human resources, demo) testified and was cross-examined on the termination procedure and the benefits computation. The defence closed its case.",
        ],
        nextAdjourned: { date: "2026-09-16", purpose: "Close of evidence and directions" },
      },
      {
        seedKey: "VEGA-LIT-12:ENDORSEMENT:04",
        sittingDate: "2026-09-16",
        category: "order",
        purpose: "Close of evidence",
        appearances: [`K. Okonkwo for the Claimant`, `B. Umeh for the Defendant`],
        transpired: [
          "The court confirmed the close of evidence and took final-address directions.",
        ],
        ordered: ["Final written addresses to be filed and exchanged within 30 days of today; adoption on a date to be fixed on notice."],
        nextAdjourned: { date: "2026-12-10", purpose: "Adoption of final written addresses" },
      },
      {
        seedKey: "VEGA-LIT-12:ENDORSEMENT:05",
        sittingDate: "2026-12-10",
        category: "appearance",
        purpose: "Adoption of final addresses",
        appearances: [`K. Okonkwo for the Claimant`, `B. Umeh for the Defendant`],
        transpired: [
          "Both final written addresses (and the Claimant's reply on points of law) were adopted as argued. Judgment was reserved.",
        ],
        nextAdjourned: { date: "2027-01-28", purpose: "Judgment" },
      },
    ],
    applications: [
      {
        seedKey: "VEGA-LIT-12:APPLICATION:01",
        party: "ours",
        applicationType: "Motion on Notice — accelerated hearing",
        description:
          "Motion for an order of accelerated hearing, on the ground that the Claimant's terminal benefits remain unpaid and the delay in the hearing timetable is causing continuing hardship.",
        filedOn: "2026-06-10",
        returnDate: "2026-07-08",
        decided: { on: "2026-07-08", outcome: "Granted. Trial to proceed on an accelerated timetable (demo ruling)." },
        note: "Filed while the defence evidence timetable slipped.",
      },
    ],
    orders: [
      {
        seedKey: "VEGA-LIT-12:ORDER:01",
        orderType: "Order granting accelerated hearing",
        description:
          "Ordered: the Claimant's motion for accelerated hearing is granted; the matter to proceed on an expedited timetable with the defence evidence on 20 May 2026.",
        madeOn: "2026-07-08",
        compliedOn: "2026-05-20",
        note: "Compliance recorded against the expedited trial date held as scheduled (demo).",
      },
      {
        seedKey: "VEGA-LIT-12:ORDER:02",
        orderType: "Further addresses order",
        description:
          "Ordered: final written addresses to be filed and exchanged within 30 days of 16 September 2026; adoption to follow on notice.",
        madeOn: "2026-09-16",
        linkedSittingSeedKey: "VEGA-LIT-12:ENDORSEMENT:04",
        deadline: { date: "2026-10-16", source: "verbatim", windowDays: 30, counting: "days" },
        compliedOn: "2026-10-15",
      },
    ],
    notes: [
      {
        seedKey: "VEGA-LIT-12:NOTE:01",
        title: "Internal memorandum — quantum of damages and benefits",
        content:
          "Quantum memo: the benefits schedule (Exhibit D3) separates the accrued-but-unpaid leave allowance, the severance computation per the employment letter's formula, and the loss-of-income claim to judgment. Recommendation: lead with the liquidated benefits; plead the general damages conservatively.",
        author: "partner",
        date: "2026-08-30",
      },
      {
        seedKey: "VEGA-LIT-12:NOTE:02",
        title: "Witness preparation conference — CW1",
        content:
          "Prepared the Claimant on the termination meeting's chronology and the benefits schedule. Her account is consistent with the documents; the termination letter's stated reason contradicts the HR minutes (demo).",
        author: "associate",
        date: "2026-02-04",
      },
      {
        seedKey: "VEGA-LIT-12:NOTE:03",
        title: "Review of the Defendant's final written address",
        content:
          "The defendant's address rests on the 'loss of confidence' defence but did not confront the HR minutes. The reply on points of law takes the contradiction head-on; authorities verified against the corpus before filing.",
        author: "associate",
        date: "2026-11-20",
      },
      {
        seedKey: "VEGA-LIT-12:NOTE:04",
        title: "Post-adoption client update",
        content:
          "Client informed: addresses adopted 10 December 2026; judgment reserved to the 28 January 2027 list. Expect the benefits sum to be recovered first; the damages head is the court's discretion. No further filings required before judgment.",
        author: "associate",
        date: "2026-12-11",
      },
    ],
    tasks: [
      {
        seedKey: "VEGA-LIT-12:TASK:01",
        title: "File the Claimant's final written address",
        description: "Draft, verify authorities, file and serve within the 30-day window.",
        assignee: "associate",
        dueDate: "2026-10-16",
        status: "done",
        priority: "high",
        doneAt: "2026-10-15",
        checklist: ["Draft complete", "Authorities verified", "Filed and served"],
      },
      {
        seedKey: "VEGA-LIT-12:TASK:02",
        title: "Prepare the reply on points of law",
        description: "Reply addressing the loss-of-confidence defence and the HR minutes contradiction.",
        assignee: "associate",
        dueDate: "2026-11-27",
        status: "done",
        priority: "high",
        doneAt: "2026-11-25",
      },
      {
        seedKey: "VEGA-LIT-12:TASK:03",
        title: "Prepare counsel's oral argument note",
        description: "Argument note for the judgment list — anticipate the court's questions on quantum.",
        assignee: "partner",
        dueDate: "2027-01-20",
        status: "pending",
        priority: "medium",
      },
      {
        seedKey: "VEGA-LIT-12:TASK:04",
        title: "Review the Defendant's final written address",
        description: "Line-by-line review against the trial record; flag the unanswered exhibits for the reply.",
        assignee: "associate",
        dueDate: "2026-11-18",
        status: "done",
        priority: "high",
        doneAt: "2026-11-17",
      },
      {
        seedKey: "VEGA-LIT-12:TASK:05",
        title: "Follow up the registry for the judgment listing",
        description: "Confirm the 28 January 2027 judgment date and notify the client.",
        assignee: "paralegal",
        dueDate: "2027-01-15",
        status: "in-progress",
        priority: "medium",
      },
    ],
    extraEvents: [
      {
        seedKey: "VEGA-LIT-12:EVENT:01",
        title: "Judgment — Daramola v. Coastal Freight (demo)",
        type: "Ruling",
        date: "2027-01-28",
        description: "Reserved judgment to be delivered.",
        court: "High Court of the Federal Capital Territory",
      },
    ],
    documents: [
      {
        seedKey: "VEGA-LIT-12:DOCUMENT:01",
        title: "Writ of Summons & Statement of Claim (Daramola, demo)",
        documentType: "writ_of_summons",
        dateFiled: "2025-09-02",
        courtProcess: true,
        doc: {
          intro: "Writ and Statement of Claim in the wrongful-termination action, claiming the unpaid benefits and damages.",
          paragraphs: [
            "The Claimant was employed as operations supervisor under a written employment letter (demo).",
            "Her termination on 12 May 2025 did not follow the disciplinary procedure in the employment letter and the HR minutes.",
            "The accrued benefits remain unpaid contrary to the letter's terms.",
          ],
          reliefs: ["A declaration that the termination was wrongful.", "The unpaid terminal benefits (demo amount).", "General damages (demo amount).", "Costs."],
        },
      },
      {
        seedKey: "VEGA-LIT-12:DOCUMENT:02",
        title: "Witness Statement on Oath — CW1 (Daramola, demo)",
        documentType: "witness_statement_on_oath",
        dateFiled: "2026-01-28",
        courtProcess: true,
        doc: {
          intro: "Statement on oath of the Claimant, adopted at the trial on 11 February 2026.",
          paragraphs: [
            "I was employed under the letter exhibited and terminated without the prescribed procedure.",
            "The benefits schedule annexed itemises the accrued-but-unpaid entitlements.",
            "The stated reason for termination contradicts the HR minutes of the same meeting.",
          ],
          exhibitRefs: ["Exhibit D1 — Employment letter (demo)", "Exhibit D2 — Termination letter (demo)", "Exhibit D3 — Benefits schedule (demo)"],
        },
      },
      {
        seedKey: "VEGA-LIT-12:DOCUMENT:03",
        title: "Final Written Address — Claimant (Daramola, demo)",
        documentType: "final_written_address",
        dateFiled: "2026-10-15",
        courtProcess: true,
        doc: {
          intro: "Claimant's final written address filed pursuant to the 16 September 2026 order.",
          paragraphs: [
            "The termination breached the contractual disciplinary procedure; the burden on the defendant was not discharged.",
            "The liquidated benefits are admitted by the schedule and remain unpaid.",
          ],
          grounds: ["The termination was wrongful [AUTHORITY TO BE VERIFIED].", "The benefits sum is liquidated and undisputed."],
        },
      },
      {
        seedKey: "VEGA-LIT-12:DOCUMENT:04",
        title: "Reply on Points of Law — Claimant (Daramola, demo)",
        documentType: "written_address",
        dateFiled: "2026-11-25",
        courtProcess: true,
        doc: {
          intro: "Claimant's reply on points of law to the Defendant's final written address.",
          paragraphs: [
            "The reply confronts the HR-minutes contradiction the defendant's address avoided.",
            "The 'loss of confidence' defence was never pleaded with the particulars the rules require.",
          ],
        },
      },
    ],
    fees: [
      { seedKey: "VEGA-LIT-12:FEE:01", label: "Professional fee — pleadings and trial phase", feeKind: "professional_fee", amountNaira: 1800000, incurredOn: "2025-09-20", paidOn: "2025-10-30", notes: "Phase billing (demo)." },
      { seedKey: "VEGA-LIT-12:FEE:02", label: "Professional fee — judgment phase", feeKind: "professional_fee", amountNaira: 1000000, incurredOn: "2026-12-10", notes: "Incurred; billed on judgment delivery (demo)." },
      { seedKey: "VEGA-LIT-12:FEE:03", label: "Counsel's appearance fee — trial (11 Feb 2026)", feeKind: "appearance_fee", amountNaira: 200000, incurredOn: "2026-02-11", paidOn: "2026-03-05", notes: "Per-appearance fee (demo)." },
      { seedKey: "VEGA-LIT-12:FEE:04", label: "Counsel's appearance fee — adoption (10 Dec 2026)", feeKind: "appearance_fee", amountNaira: 200000, incurredOn: "2026-12-10", notes: "Incurred; outstanding (demo)." },
      { seedKey: "VEGA-LIT-12:FEE:05", label: "Disbursement — transport and commissioning (illustrative)", feeKind: "disbursement", amountNaira: 95000, incurredOn: "2026-02-09", paidOn: "2026-02-10", notes: "Illustrative demo transaction." },
    ],
    trust: [
      { seedKey: "VEGA-LIT-12:TRUST:01", type: "deposit", amountNaira: 2000000, description: "Client funds received into trust — Daramola wrongful termination (demo).", date: "2025-09-10", reference: "DVS-TR-001" },
      { seedKey: "VEGA-LIT-12:TRUST:02", type: "transfer", amountNaira: 1890000, description: "Transfer to operating funds — settled phase-1 fee and reimbursed disbursements (demo).", date: "2025-11-05", reference: "DVS-TR-002" },
      { seedKey: "VEGA-LIT-12:TRUST:03", type: "withdrawal", amountNaira: 95000, description: "Client-attributed disbursement from trust — transport and commissioning (illustrative demo).", date: "2026-02-10", reference: "DVS-TR-003" },
    ],
  },

  {
    seedKey: "VEGA-LIT-13",
    title: "Kestrel Networks Ltd v. Nigerian Communications Commission (DEMO)",
    suitNumber: "FHC/L/CS/1105/2025 (demo)",
    court: "Federal High Court",
    judicialDivision: "Lagos Judicial Division",
    practiceArea: "Litigation",
    type: "Civil Litigation",
    stage: "Pre-Trial",
    description:
      "Fictional regulatory judicial-review dispute: challenge to a demonstration spectrum-access directive. Preliminary objection dismissed with costs; briefs ordered; substantive hearing scheduled. Demo matter with fictional parties and a fictional regulator position.",
    client: { name: "Kestrel Networks Ltd (DEMO)", email: "client.kestrel@demo.vega.pp-suite.test", phone: "+2340100000026" },
    assigned: ["partner", "associate", "paralegal"],
    presidingJudge: "Hon. Justice I. K. Mohammed (demo)",
    opposingCounsel: "Federal Regulatory Counsel Unit (demo)",
    sittings: [
      {
        seedKey: "VEGA-LIT-13:ENDORSEMENT:01",
        sittingDate: "2025-08-21",
        category: "appearance",
        purpose: "Mention",
        appearances: [`A. Ogunleye ${J}`, "No appearance for the Commission"],
        transpired: [
          "First mention. The Commission had not yet filed its processes; service on the regulator's legal unit was confirmed on the file.",
        ],
        ordered: ["The Commission to file its response within the period allowed by the rules."],
        nextAdjourned: { date: "2025-10-30", purpose: "Hearing of the preliminary objection" },
      },
      {
        seedKey: "VEGA-LIT-13:ENDORSEMENT:02",
        sittingDate: "2025-10-30",
        category: "appearance",
        purpose: "Preliminary objection",
        appearances: [`A. Ogunleye ${J}`, `L. Garba for the Commission`],
        transpired: [
          "The Commission's preliminary objection challenging the applicant's locus and the mode of commencement was argued; the court reserved its ruling.",
        ],
        nextAdjourned: { date: "2025-11-18", purpose: "Ruling on the preliminary objection" },
      },
      {
        seedKey: "VEGA-LIT-13:ENDORSEMENT:03",
        sittingDate: "2025-11-18",
        category: "costs",
        purpose: "Ruling — preliminary objection",
        appearances: [`A. Ogunleye ${J}`, `L. Garba for the Commission`],
        transpired: [
          "Ruling delivered: the preliminary objection was DISMISSED. The court held the applicant had the requisite locus and the originating motion was properly commenced.",
        ],
        ordered: ["The substantive application to proceed to hearing on the adjourned date."],
        costs: "Costs of ₦400,000 (demo illustrative) in favour of the applicant against the Commission.",
        nextAdjourned: { date: "2026-11-12", purpose: "Scheduling conference" },
      },
      {
        seedKey: "VEGA-LIT-13:ENDORSEMENT:04",
        sittingDate: "2026-11-12",
        category: "order",
        purpose: "Scheduling conference",
        appearances: [`K. Okonkwo ${J}`, `L. Garba for the Commission`],
        transpired: [
          "The court issued the timetable for the substantive hearing: briefs to be exchanged before the hearing dates.",
        ],
        ordered: ["Applicant's brief within 30 days of today; the Commission's brief within 30 days of service of the applicant's brief; reply within the rules' window."],
        nextAdjourned: { date: "2027-02-03", purpose: "Substantive hearing" },
      },
    ],
    applications: [
      {
        seedKey: "VEGA-LIT-13:APPLICATION:01",
        party: "opposing",
        applicationType: "Notice of Preliminary Objection",
        description:
          "The Commission's preliminary objection challenging the applicant's locus standi and contending that the directive challenged is an internal administrative measure not amenable to the reliefs sought.",
        filedOn: "2025-09-12",
        returnDate: "2025-10-30",
        linkedSittingSeedKey: "VEGA-LIT-13:ENDORSEMENT:02",
        decided: { on: "2025-11-18", outcome: "Dismissed with ₦400,000 (demo) costs against the Commission (demo ruling)." },
        note: "Argued 30 October 2025; ruling delivered 18 November 2025.",
      },
    ],
    orders: [
      {
        seedKey: "VEGA-LIT-13:ORDER:01",
        orderType: "Costs order",
        description:
          "Ordered: the Commission to pay the applicant's costs of the preliminary objection assessed at ₦400,000 (demo illustrative) within 14 days.",
        madeOn: "2025-11-18",
        linkedSittingSeedKey: "VEGA-LIT-13:ENDORSEMENT:03",
        deadline: { date: "2025-12-02", source: "verbatim", windowDays: 14, counting: "days" },
        compliedOn: "2025-12-01",
      },
      {
        seedKey: "VEGA-LIT-13:ORDER:02",
        orderType: "Directions — briefs timetable",
        description:
          "Ordered: the applicant's brief to be filed and served within 30 days of 12 November 2026; the Commission's brief within 30 days of service; hearing on 3 February 2027.",
        madeOn: "2026-11-12",
        linkedSittingSeedKey: "VEGA-LIT-13:ENDORSEMENT:04",
        deadline: { date: "2026-12-12", source: "verbatim", windowDays: 30, counting: "days" },
        compliedOn: "2026-12-08",
      },
    ],
    notes: [
      {
        seedKey: "VEGA-LIT-13:NOTE:01",
        title: "Instructions and regulatory posture conference",
        content:
          "Conference with the client's regulatory lead: the demonstration directive (demo) would sterilise the client's pilot spectrum allocation for 18 months. Objective: set the directive aside or compel a fresh hearing. The record-of-decision bundle is complete.",
        author: "partner",
        date: "2025-07-28",
      },
      {
        seedKey: "VEGA-LIT-13:NOTE:02",
        title: "Review of the directive and the supporting affidavit",
        content:
          "Reviewed the directive text and the Commission's affidavit: the consultation step required by the regulator's own procedure (demo) was skipped. That omission anchors the fair-hearing ground.",
        author: "associate",
        date: "2025-08-10",
      },
      {
        seedKey: "VEGA-LIT-13:NOTE:03",
        title: "Strategy note — relief framing for the brief",
        content:
          "Frame the reliefs as certiorari-style quashing plus mandamus-style re-hearing, avoiding any relief that asks the court to reallocate spectrum directly. Authorities to be verified against the corpus before the brief is filed.",
        author: "partner",
        date: "2026-11-20",
      },
    ],
    tasks: [
      {
        seedKey: "VEGA-LIT-13:TASK:01",
        title: "File the applicant's brief",
        description: "Draft, verify authorities, file and serve within the 30-day window from 12 November 2026.",
        assignee: "associate",
        dueDate: "2026-12-12",
        status: "done",
        priority: "high",
        doneAt: "2026-12-08",
        checklist: ["Draft", "Authorities verified", "Filed and served"],
      },
      {
        seedKey: "VEGA-LIT-13:TASK:02",
        title: "Monitor the Commission's brief",
        description: "Diary the Commission's 30-day window from service; obtain the brief on filing and circulate to counsel.",
        assignee: "paralegal",
        dueDate: "2027-01-11",
        status: "in-progress",
        priority: "medium",
      },
      {
        seedKey: "VEGA-LIT-13:TASK:03",
        title: "Compile the record extracts",
        description: "Assemble the certified record extracts relied on in the brief (directive, correspondence, hearing minutes).",
        assignee: "paralegal",
        dueDate: "2026-11-28",
        status: "done",
        priority: "medium",
        doneAt: "2026-11-26",
      },
      {
        seedKey: "VEGA-LIT-13:TASK:04",
        title: "Prepare the hearing note",
        description: "Hearing note for 3 February 2027: fair-hearing ground first, then the consultation omission.",
        assignee: "associate",
        dueDate: "2027-01-27",
        status: "pending",
        priority: "high",
      },
    ],
    extraEvents: [
      {
        seedKey: "VEGA-LIT-13:EVENT:01",
        title: "Brief filing deadline — Commission's brief (Kestrel, demo)",
        type: "Filing Deadline",
        date: "2027-01-11",
        description: "The Commission's 30-day window from service of the applicant's brief expires.",
        court: "Federal High Court",
      },
    ],
    documents: [
      {
        seedKey: "VEGA-LIT-13:DOCUMENT:01",
        title: "Originating Motion + Statement in Support (Kestrel, demo)",
        documentType: "originating_motion",
        dateFiled: "2025-07-15",
        courtProcess: true,
        doc: {
          intro: "Originating motion seeking judicial review of the demonstration directive (demo), with the statement in support and the reliefs.",
          paragraphs: [
            "The applicant holds a demonstration spectrum allocation under the regulator's pilot framework (demo).",
            "The directive of 20 June 2025 suspended the pilot without the consultation step the regulator's procedure requires.",
          ],
          reliefs: ["An order quashing the directive.", "An order compelling a fresh hearing consistent with the regulator's procedure.", "Costs."],
          grounds: ["Breach of fair hearing [AUTHORITY TO BE VERIFIED].", "The directive exceeds the enabling procedure [AUTHORITY TO BE VERIFIED]."],
        },
      },
      {
        seedKey: "VEGA-LIT-13:DOCUMENT:02",
        title: "Affidavit in Support (Kestrel, demo)",
        documentType: "supporting_affidavit",
        dateFiled: "2025-07-15",
        courtProcess: true,
        doc: {
          intro: "Supporting affidavit exhibiting the directive, the correspondence and the pilot records.",
          affidavitParagraphs: [
            "That I am the client's regulatory lead and swear to the exhibits annexed from the company's records.",
            "That no consultation or hearing preceded the directive.",
          ],
          exhibitRefs: ["Exhibit K1 — The directive (demo)", "Exhibit K2 — Correspondence (demo)", "Exhibit K3 — Pilot allocation records (demo)"],
        },
      },
      {
        seedKey: "VEGA-LIT-13:DOCUMENT:03",
        title: "Notice of Preliminary Objection (Commission, demo)",
        documentType: "notice_of_preliminary_objection",
        dateFiled: "2025-09-12",
        courtProcess: true,
        doc: {
          intro: "The Commission's preliminary objection on locus and mode of commencement (filed process received from opposing counsel).",
          paragraphs: ["The objection contends the applicant lacks locus and that the directive is an internal administrative measure."],
        },
      },
      {
        seedKey: "VEGA-LIT-13:DOCUMENT:04",
        title: "Applicant's Brief (Kestrel, demo)",
        documentType: "written_address",
        dateFiled: "2026-12-08",
        courtProcess: true,
        doc: {
          intro: "Applicant's brief filed per the 12 November 2026 directions.",
          paragraphs: [
            "The brief develops the fair-hearing ground and the consultation omission on the record extracts.",
            "All authorities cited are verified against the firm's legal corpus or flagged for verification.",
          ],
          grounds: ["Fair hearing [AUTHORITY TO BE VERIFIED].", "Procedural ultra vires [AUTHORITY TO BE VERIFIED]."],
        },
      },
    ],
    fees: [
      { seedKey: "VEGA-LIT-13:FEE:01", label: "Professional fee — review phase", feeKind: "professional_fee", amountNaira: 2400000, incurredOn: "2025-08-01", paidOn: "2025-09-15", notes: "Phase billing (demo)." },
      { seedKey: "VEGA-LIT-13:FEE:02", label: "Professional fee — brief and hearing phase", feeKind: "professional_fee", amountNaira: 1600000, incurredOn: "2026-12-08", notes: "Incurred; outstanding until the substantive hearing (demo)." },
      { seedKey: "VEGA-LIT-13:FEE:03", label: "Counsel's appearance fee — PO hearing (30 Oct 2025)", feeKind: "appearance_fee", amountNaira: 250000, incurredOn: "2025-10-30", paidOn: "2025-11-14", notes: "Per-appearance fee (demo)." },
      { seedKey: "VEGA-LIT-13:FEE:04", label: "Disbursement — printing and pagination of record extracts (illustrative)", feeKind: "disbursement", amountNaira: 65000, incurredOn: "2026-11-26", paidOn: "2026-11-27", notes: "Illustrative demo transaction." },
    ],
    trust: [
      { seedKey: "VEGA-LIT-13:TRUST:01", type: "deposit", amountNaira: 3000000, description: "Client funds received into trust — Kestrel regulatory review (demo).", date: "2025-07-20", reference: "KNL-TR-001" },
      { seedKey: "VEGA-LIT-13:TRUST:02", type: "transfer", amountNaira: 2715000, description: "Transfer to operating funds — settled review-phase fee, costs received for the client and reimbursed disbursements (demo).", date: "2025-12-05", reference: "KNL-TR-002" },
      { seedKey: "VEGA-LIT-13:TRUST:03", type: "withdrawal", amountNaira: 65000, description: "Client-attributed disbursement from trust — printing and pagination (illustrative demo).", date: "2026-11-27", reference: "KNL-TR-003" },
    ],
  },

  {
    seedKey: "VEGA-LIT-14",
    title: "In re Estate of Dr. Nnamdi Okeke (DEMO)",
    suitNumber: "LD/PR/0447/2026 (demo)",
    court: "High Court of Lagos State",
    judicialDivision: "Probate Registry",
    practiceArea: "Probate",
    type: "Civil Litigation",
    stage: "Pleadings",
    description:
      "Contested will and probate caveat: the executors' grant is opposed by a caveat; probate action commenced; directions issued; pleadings in exchange. Demo matter with fictional parties.",
    client: { name: "Mrs. Adaeze Okeke-Iwu (DEMO)", email: "client.okeke@demo.vega.pp-suite.test", phone: "+2340100000027" },
    assigned: ["partner", "associate", "paralegal"],
    presidingJudge: "Hon. Justice R. N. Eze (demo)",
    opposingCounsel: "Ibekwe Chambers (demo)",
    sittings: [
      {
        seedKey: "VEGA-LIT-14:ENDORSEMENT:01",
        sittingDate: "2026-10-06",
        category: "appearance",
        purpose: "Mention (Probate Registry)",
        appearances: [`K. Okonkwo for the Executors/Applicants`, "No appearance for the Caveator"],
        transpired: [
          "First mention before the Probate Registrar. The caveat entered by the respondent was confirmed on the file; the caveator had not been served with the probate action.",
        ],
        ordered: ["The executors to effect service of the probate action on the caveator within 14 days."],
        nextAdjourned: { date: "2026-11-17", purpose: "Report on service and directions" },
      },
      {
        seedKey: "VEGA-LIT-14:ENDORSEMENT:02",
        sittingDate: "2026-11-17",
        category: "order",
        purpose: "Directions",
        appearances: [`K. Okonkwo for the Executors/Applicants`, `T. Ibekwe for the Caveator`],
        transpired: [
          "Service on the caveator was perfected; counsel announced appearance for the caveator.",
          "The court issued the timetable for the probate action: pleadings to define the attestation and capacity disputes.",
        ],
        ordered: ["Pleadings to be filed and exchanged within 21 days of today; the executors' application for a limited grant to be heard on the next date."],
        nextAdjourned: { date: "2027-01-26", purpose: "Hearing of the executors' application" },
      },
      {
        seedKey: "VEGA-LIT-14:ENDORSEMENT:03",
        sittingDate: "2026-12-21",
        category: "adjournment",
        purpose: "Mention",
        appearances: [`K. Okonkwo for the Executors/Applicants`, `T. Ibekwe for the Caveator`],
        transpired: [
          "Mention. Pleadings were exchanged in the direction window (filed 8 December 2026). The executors' application papers were served on the caveator on 18 December 2026.",
          "The matter was adjourned to enable the caveator's response to the application to be filed.",
        ],
        nextAdjourned: { date: "2027-01-26", purpose: "Hearing of the executors' application" },
      },
    ],
    applications: [
      {
        seedKey: "VEGA-LIT-14:APPLICATION:01",
        party: "ours",
        applicationType: "Executors' application — limited grant pending the dispute",
        description:
          "Application by the executors for a limited grant (limited to collecting and preserving the estate's assets and paying debts) pending the determination of the caveat dispute, on the ground that the estate's tenanted property is deteriorating without management.",
        filedOn: "2026-11-25",
        returnDate: "2027-01-26",
        linkedSittingSeedKey: "VEGA-LIT-14:ENDORSEMENT:02",
        note: "Return date fixed by the Probate Registrar (demo).",
      },
      {
        seedKey: "VEGA-LIT-14:APPLICATION:02",
        party: "opposing",
        applicationType: "Caveator's application — objections to the grant",
        description:
          "The caveator's application to set down its objections to the grant: want of due execution of the will (demo), want of capacity and undue influence as particularised in the affidavit.",
        filedOn: "2026-12-02",
        returnDate: "2027-01-26",
        note: "Filed with the caveator's affidavit in support; response pending.",
      },
    ],
    orders: [
      {
        seedKey: "VEGA-LIT-14:ORDER:01",
        orderType: "Probate directions order",
        description:
          "Ordered: pleadings in the probate action to be filed and exchanged within 21 days of 17 November 2026; the executors' application for a limited grant to be heard on 26 January 2027.",
        madeOn: "2026-11-17",
        linkedSittingSeedKey: "VEGA-LIT-14:ENDORSEMENT:02",
        deadline: { date: "2026-12-08", source: "verbatim", windowDays: 21, counting: "days" },
        compliedOn: "2026-12-08",
      },
    ],
    notes: [
      {
        seedKey: "VEGA-LIT-14:NOTE:01",
        title: "Client conference with the executor",
        content:
          "Conference with the client (executor and daughter of the deceased, demo): the will's attestation was supervised by the deceased's solicitor of 30 years; the caveat's undue-influence allegations rest on a 2023 letter the family disputes. Objective: protect the estate assets first (limited grant), then contest the caveat.",
        author: "associate",
        date: "2026-09-30",
      },
      {
        seedKey: "VEGA-LIT-14:NOTE:02",
        title: "Registry search notes — caveat and will deposit",
        content:
          "Registry searches confirmed: the will was deposited with the Probate Registry in 2019 (demo); the caveat was entered on 2 September 2026 by the deceased's sibling through Ibekwe Chambers. No other grants or caveats on the estate.",
        author: "paralegal",
        date: "2026-10-02",
      },
      {
        seedKey: "VEGA-LIT-14:NOTE:03",
        title: "Instructions on the caveat response",
        content:
          "Instructions confirmed: contest the caveat on attestation and capacity; depose the attesting witness and the family doctor. The limited-grant application proceeds regardless so the tenanted property remains managed.",
        author: "partner",
        date: "2026-11-20",
      },
    ],
    tasks: [
      {
        seedKey: "VEGA-LIT-14:TASK:01",
        title: "Obtain certified true copy of the deposited will",
        description: "CTC of the will from the Probate Registry for the attestation bundle.",
        assignee: "paralegal",
        dueDate: "2026-10-20",
        status: "done",
        priority: "high",
        doneAt: "2026-10-16",
      },
      {
        seedKey: "VEGA-LIT-14:TASK:02",
        title: "Verify the will's attestation bundle",
        description: "Locate the attesting witnesses and the supervising solicitor; assemble the attestation evidence.",
        assignee: "paralegal",
        dueDate: "2027-01-10",
        status: "in-progress",
        priority: "high",
        checklist: ["CTC obtained", "Witness 1 located", "Supervising solicitor briefed"],
      },
      {
        seedKey: "VEGA-LIT-14:TASK:03",
        title: "Draft the executors' affidavit in support of the limited grant",
        description: "Affidavit covering the estate's assets, the tenanted property's condition and the need for a limited grant.",
        assignee: "associate",
        dueDate: "2026-12-18",
        status: "done",
        priority: "high",
        doneAt: "2026-12-16",
      },
      {
        seedKey: "VEGA-LIT-14:TASK:04",
        title: "Brief counsel on the caveat grounds",
        description: "Memorandum on the caveat's three grounds and the responsive evidence for each.",
        assignee: "associate",
        dueDate: "2026-11-10",
        status: "done",
        priority: "medium",
        doneAt: "2026-11-08",
      },
      {
        seedKey: "VEGA-LIT-14:TASK:05",
        title: "Serve the application papers on the caveator",
        description: "Serve the limited-grant application and hearing notice; file the service returns.",
        assignee: "paralegal",
        dueDate: "2026-12-19",
        status: "done",
        priority: "medium",
        doneAt: "2026-12-18",
      },
    ],
    extraEvents: [
      {
        seedKey: "VEGA-LIT-14:EVENT:01",
        title: "Hearing — executors' limited-grant application (Okeke estate, demo)",
        type: "Court Hearing",
        date: "2027-01-26",
        description: "Application listed before the Probate Registrar per the directions.",
        court: "High Court of Lagos State",
      },
    ],
    documents: [
      {
        seedKey: "VEGA-LIT-14:DOCUMENT:01",
        title: "Probate Petition / Originating Summons (Okeke estate, demo)",
        documentType: "originating_summons",
        dateFiled: "2026-09-25",
        courtProcess: true,
        doc: {
          intro: "Originating process in the probate action commenced by the executors notwithstanding the caveat, seeking determination of the attestation and capacity disputes.",
          paragraphs: [
            "The deceased executed the will of 12 March 2019 (demo) with two attesting witnesses under the supervision of his solicitor.",
            "The caveat of 2 September 2026 contests due execution and capacity without particularising the facts.",
          ],
          reliefs: ["A declaration that the will is valid.", "An order that the grant issue to the executors.", "Costs."],
        },
      },
      {
        seedKey: "VEGA-LIT-14:DOCUMENT:02",
        title: "Caveat Notice + Caveator's Affidavit (Okeke estate, demo)",
        documentType: "counter_affidavit",
        dateFiled: "2026-09-02",
        courtProcess: true,
        doc: {
          intro: "The caveat entered by the deceased's sibling and its supporting affidavit (received process).",
          affidavitParagraphs: [
            "That the caveator believes the will was not duly executed.",
            "That the deceased lacked capacity in 2019 and was unduly influenced (demo allegations).",
          ],
        },
      },
      {
        seedKey: "VEGA-LIT-14:DOCUMENT:03",
        title: "Motion — limited grant + Affidavit in Support (Okeke estate, demo)",
        documentType: "motion_on_notice",
        dateFiled: "2026-11-25",
        courtProcess: true,
        doc: {
          intro: "Executors' application for a limited grant pending the caveat dispute.",
          affidavitParagraphs: [
            "That the estate's tenanted property requires active management pending the dispute.",
            "That the limited grant is confined to collecting and preserving assets and paying debts [AUTHORITY TO BE VERIFIED].",
          ],
        },
      },
      {
        seedKey: "VEGA-LIT-14:DOCUMENT:04",
        title: "Exhibit Index — Will bundle (Okeke estate, demo)",
        documentType: "list_of_documents",
        dateFiled: "2026-12-08",
        doc: {
          intro: "Index of the attestation and capacity exhibits.",
          exhibitRefs: ["W1 — CTC of the will (demo)", "W2 — Attesting witness statements (demo)", "W3 — Medical capacity records (demo)"],
          paragraphs: ["The index tracks the will bundle as paginated for the January 2027 hearing."],
        },
      },
    ],
    fees: [
      { seedKey: "VEGA-LIT-14:FEE:01", label: "Professional fee — probate action (first tranche)", feeKind: "professional_fee", amountNaira: 900000, incurredOn: "2026-10-01", paidOn: "2026-10-22", notes: "Tranche billing per the engagement letter (demo)." },
      { seedKey: "VEGA-LIT-14:FEE:02", label: "Professional fee — caveat hearing phase", feeKind: "professional_fee", amountNaira: 900000, incurredOn: "2026-12-21", notes: "Incurred; outstanding until the caveat is determined (demo)." },
      { seedKey: "VEGA-LIT-14:FEE:03", label: "Disbursement — registry searches and CTCs (illustrative)", feeKind: "disbursement", amountNaira: 45000, incurredOn: "2026-10-02", paidOn: "2026-10-03", notes: "Illustrative demo transaction, NOT a verified statutory probate tariff." },
      { seedKey: "VEGA-LIT-14:FEE:04", label: "Disbursement — document commissioning (illustrative)", feeKind: "disbursement", amountNaira: 25000, incurredOn: "2026-12-16", paidOn: "2026-12-16", notes: "Illustrative demo transaction." },
    ],
    trust: [
      { seedKey: "VEGA-LIT-14:TRUST:01", type: "deposit", amountNaira: 1000000, description: "Client funds received into trust — Okeke probate action (demo).", date: "2026-10-05", reference: "OKE-TR-001" },
      { seedKey: "VEGA-LIT-14:TRUST:02", type: "transfer", amountNaira: 970000, description: "Transfer to operating funds — settled first-tranche fee and reimbursed registry disbursements (demo).", date: "2026-10-28", reference: "OKE-TR-002" },
    ],
  },

  // ─── 15T: the appeal's PARENT trial record (judgment + enforcement) ──────
  {
    seedKey: "VEGA-LIT-15T",
    title: "Arise Energy Ltd v. Bako Infrastructure Ltd (DEMO)",
    suitNumber: "LSD/7734/2023 (demo)",
    court: "High Court of Lagos State",
    judicialDivision: "Lagos Judicial Division",
    practiceArea: "Litigation",
    type: "Civil Litigation",
    stage: "Post-Judgment",
    description:
      "Parent trial record of the appeal (VEGA-LIT-15): commercial supply-and-installation dispute reduced to judgment, followed by post-judgment enforcement by garnishee proceedings. Judgment delivered; partial recovery; enforcement continues. Demo matter with fictional parties.",
    client: { name: "Arise Energy Ltd (DEMO)", email: "client.arise@demo.vega.pp-suite.test", phone: "+2340100000028" },
    assigned: ["partner", "associate", "paralegal"],
    presidingJudge: "Hon. Justice O. A. Balogun (demo)",
    opposingCounsel: "Sadiq, Ade & Co. (demo)",
    marksOnAppeal: true,
    sittings: [
      {
        seedKey: "VEGA-LIT-15T:ENDORSEMENT:01",
        sittingDate: "2025-04-11",
        category: "ruling",
        purpose: "Judgment",
        appearances: [`A. Ogunleye ${J}`, `M. Sadiq for the Defendant`],
        transpired: [
          "Judgment delivered: judgment entered for the Claimant against the Defendant in the sum of ₦86,500,000.00 (demo) being the unpaid balance of the supply-and-installation contract, with interest at 10% per annum from the date of judgment until final liquidation [rate recorded as argued in the demo case; AUTHORITY TO BE VERIFIED].",
          "Costs assessed in favour of the Claimant.",
        ],
        costs: "Costs of ₦1,500,000 (demo illustrative) in favour of the Claimant.",
      },
      {
        seedKey: "VEGA-LIT-15T:ENDORSEMENT:02",
        sittingDate: "2025-05-06",
        category: "order",
        purpose: "Post-judgment motion",
        appearances: [`A. Ogunleye ${J}`, `M. Sadiq for the Defendant/Judgment Debtor`],
        transpired: [
          "The judgment debtor's motion for stay of execution pending appeal was refused: the court found no arguable appeal point disclosed and no nugatory risk demonstrated on the papers.",
          "The court granted the judgment creditor leave to commence enforcement proceedings.",
        ],
        ordered: ["Stay refused; leave to enforce granted."],
        nextAdjourned: { date: "2026-03-20", purpose: "Hearing of the garnishee order nisi" },
      },
      {
        seedKey: "VEGA-LIT-15T:ENDORSEMENT:03",
        sittingDate: "2026-06-30",
        category: "ruling",
        purpose: "Garnishee order absolute",
        appearances: [`K. Okonkwo ${J}`, `M. Sadiq for the Judgment Debtor`, "No representation for the Garnishee bank (served, absent)"],
        transpired: [
          "The garnishee order nisi of 20 March 2026 was made ABSOLUTE against the judgment debtor's account with the garnishee bank in the sum of ₦41,200,000.00 (demo), the debt having been established to the credit balance shown on the bank's affidavit.",
          "The court directed the release of the attached sum to the judgment creditor and left the balance of the judgment debt recoverable by other lawful means.",
        ],
        ordered: ["Garnishee order absolute: ₦41,200,000.00 (demo) released to the judgment creditor."],
      },
    ],
    applications: [
      {
        seedKey: "VEGA-LIT-15T:APPLICATION:01",
        party: "opposing",
        applicationType: "Motion for Stay of Execution",
        description:
          "Judgment debtor's motion for stay of execution of the judgment delivered 11 April 2025, pending an appeal it intended to file, contending a strong appeal point on the interest computation.",
        filedOn: "2025-04-28",
        returnDate: "2025-05-06",
        linkedSittingSeedKey: "VEGA-LIT-15T:ENDORSEMENT:02",
        decided: { on: "2025-05-06", outcome: "Refused. Leave to enforce granted to the judgment creditor (demo ruling)." },
        note: "Refusal recorded on the post-judgment motion date.",
      },
      {
        seedKey: "VEGA-LIT-15T:APPLICATION:02",
        party: "ours",
        applicationType: "Garnishee proceedings — order nisi",
        description:
          "Garnishee proceedings commenced against the judgment debtor's bankers to attach the credit balance in the debtor's current account towards satisfaction of the judgment debt of ₦86,500,000.00 (demo) plus accrued interest.",
        filedOn: "2026-02-10",
        returnDate: "2026-03-20",
        decided: { on: "2026-03-20", outcome: "Garnishee order nisi granted against the garnishee bank (demo order)." },
        note: "Nisi granted on 20 March 2026; absolute sought after the bank's affidavit.",
      },
      {
        seedKey: "VEGA-LIT-15T:APPLICATION:03",
        party: "ours",
        applicationType: "Garnishee proceedings — order absolute",
        description:
          "Application to make the garnishee order nisi absolute following the garnishee bank's affidavit showing the credit balance available for attachment.",
        filedOn: "2026-05-28",
        returnDate: "2026-06-30",
        linkedSittingSeedKey: "VEGA-LIT-15T:ENDORSEMENT:03",
        decided: { on: "2026-06-30", outcome: "Garnishee order absolute made: ₦41,200,000.00 (demo) to be released to the judgment creditor." },
        note: "Absolute order concluded the first garnishee sequence; the balance continues.",
      },
    ],
    orders: [
      {
        seedKey: "VEGA-LIT-15T:ORDER:01",
        orderType: "Garnishee order nisi",
        description:
          "Ordered: the garnishee bank to show cause why the credit balance in the judgment debtor's account should not be attached towards satisfaction of the judgment debt; the debit of the account to be stayed pending the return date.",
        madeOn: "2026-03-20",
        note: "Nisi stage of the enforcement sequence (demo).",
      },
      {
        seedKey: "VEGA-LIT-15T:ORDER:02",
        orderType: "Garnishee order absolute",
        description:
          "Ordered: the garnishee order nisi is made ABSOLUTE; the sum of ₦41,200,000.00 (demo) attached is to be released to the judgment creditor in satisfaction of the judgment debt. The outstanding balance remains recoverable by other lawful means.",
        madeOn: "2026-06-30",
        linkedSittingSeedKey: "VEGA-LIT-15T:ENDORSEMENT:03",
        compliedOn: "2026-07-15",
      },
    ],
    notes: [
      {
        seedKey: "VEGA-LIT-15T:NOTE:01",
        title: "Enforcement strategy — garnishee first, then asset tracing",
        content:
          "Enforcement memo: the debtor's bank account showed a healthy credit balance at the nisi stage; attach first. The remaining balance traces to two receivable contracts (demo); asset-tracing steps only if the appeal does not disturb the judgment.",
        author: "partner",
        date: "2026-02-05",
      },
      {
        seedKey: "VEGA-LIT-15T:NOTE:02",
        title: "Post-hearing report — garnishee absolute",
        content:
          "Order absolute made 30 June 2026; the bank released ₦41,200,000.00 (demo) on 15 July 2026. Balance outstanding: the principal remainder plus accrued interest. Client updated on the appeal risk (the debtor has filed notice of appeal — see the appellate matter).",
        author: "associate",
        date: "2026-07-16",
      },
      {
        seedKey: "VEGA-LIT-15T:NOTE:03",
        title: "Registry follow-up — appeal record transmission",
        content:
          "Registry confirmed the record of appeal in the appellate matter was compiled and transmitted; the trial file's certified copies are on the appellate record. Monitor the stay motion listed with the appeal.",
        author: "paralegal",
        date: "2026-10-24",
      },
    ],
    tasks: [
      {
        seedKey: "VEGA-LIT-15T:TASK:01",
        title: "Obtain the certified true copy of the judgment",
        description: "CTC of the 11 April 2025 judgment for the garnishee and appellate records.",
        assignee: "paralegal",
        dueDate: "2025-04-30",
        status: "done",
        priority: "high",
        doneAt: "2025-04-25",
      },
      {
        seedKey: "VEGA-LIT-15T:TASK:02",
        title: "Trace the judgment debtor's bankers for the garnishee",
        description: "Identify the debtor's operational account and bank branch through the contract documents and prior payment records.",
        assignee: "paralegal",
        dueDate: "2026-02-06",
        status: "done",
        priority: "high",
        doneAt: "2026-02-04",
      },
      {
        seedKey: "VEGA-LIT-15T:TASK:03",
        title: "Review the notice and grounds of appeal",
        description: "Review the appellant's grounds against the trial record; brief the appellate team on the enforcement ruling's exposure.",
        assignee: "associate",
        dueDate: "2026-09-12",
        status: "done",
        priority: "high",
        doneAt: "2026-09-10",
      },
      {
        seedKey: "VEGA-LIT-15T:TASK:04",
        title: "Verify the garnishee release posting",
        description: "Confirm the client's receipt of the ₦41,200,000.00 (demo) release and reconcile it against the judgment debt schedule.",
        assignee: "associate",
        dueDate: "2026-07-24",
        status: "done",
        priority: "medium",
        doneAt: "2026-07-22",
        checklist: ["Bank advice received", "Ledger reconciled", "Client notified"],
      },
      {
        seedKey: "VEGA-LIT-15T:TASK:05",
        title: "Compile the judgment-debt interest computation",
        description: "Running interest computation to date for the enforcement balance statement (rate as recorded in the demo judgment; AUTHORITY TO BE VERIFIED).",
        assignee: "paralegal",
        dueDate: "2027-01-31",
        status: "in-progress",
        priority: "medium",
      },
    ],
    extraEvents: [
      {
        seedKey: "VEGA-LIT-15T:EVENT:01",
        title: "Record of Appeal deadline (Arise trial record, demo)",
        type: "Record of Appeal Deadline",
        date: "2026-12-21",
        description: "Trial-file contributions to the appellate record were due per the Court of Appeal directions.",
        court: "High Court of Lagos State",
      },
    ],
    documents: [
      {
        seedKey: "VEGA-LIT-15T:DOCUMENT:01",
        title: "Judgment (Arise v. Bako trial, demo)",
        documentType: "written_address",
        dateFiled: "2025-04-11",
        courtProcess: true,
        doc: {
          intro: "Certified true copy of the trial court's judgment of 11 April 2025 in the supply-and-installation dispute.",
          paragraphs: [
            "The court found the contract sum due and unpaid and entered judgment of ₦86,500,000.00 (demo).",
            "Interest at 10% per annum from judgment until final liquidation [rate as recorded in the demo case; AUTHORITY TO BE VERIFIED].",
          ],
        },
      },
      {
        seedKey: "VEGA-LIT-15T:DOCUMENT:02",
        title: "Garnishee Application + Affidavit (Arise trial, demo)",
        documentType: "garnishee_application",
        dateFiled: "2026-02-10",
        courtProcess: true,
        doc: {
          intro: "Garnishee proceedings commenced to attach the judgment debtor's bank credit balance.",
          affidavitParagraphs: [
            "That the judgment debt remains wholly or partly unsatisfied.",
            "That the garnishee bank holds a credit balance to the judgment debtor's credit (per the bank records exhibited, demo).",
          ],
        },
      },
      {
        seedKey: "VEGA-LIT-15T:DOCUMENT:03",
        title: "Garnishee Order Absolute (Arise trial, demo)",
        documentType: "garnishee_application",
        dateFiled: "2026-06-30",
        courtProcess: true,
        doc: {
          intro: "Certified copy of the garnishee order absolute of 30 June 2026.",
          paragraphs: [
            "The order directs the release of ₦41,200,000.00 (demo) to the judgment creditor.",
            "The balance of the judgment debt remains recoverable by other lawful means.",
          ],
        },
      },
      {
        seedKey: "VEGA-LIT-15T:DOCUMENT:04",
        title: "Statement of Claim (Arise trial, demo)",
        documentType: "statement_of_claim",
        dateFiled: "2023-10-12",
        courtProcess: true,
        doc: {
          intro: "Statement of Claim in the original supply-and-installation dispute (the parent record of the appeal).",
          paragraphs: [
            "The Claimant pleads the contract for the supply and installation of power infrastructure (demo).",
            "The Defendant took delivery and certified the works but defaulted on the final two milestones.",
          ],
          reliefs: ["The contract balance (demo amount).", "Interest.", "Costs."],
        },
      },
    ],
    fees: [
      { seedKey: "VEGA-LIT-15T:FEE:01", label: "Professional fee — trial and judgment phase", feeKind: "professional_fee", amountNaira: 2500000, incurredOn: "2025-04-14", paidOn: "2025-06-10", notes: "Phase billing; settled after judgment (demo)." },
      { seedKey: "VEGA-LIT-15T:FEE:02", label: "Professional fee — enforcement phase", feeKind: "professional_fee", amountNaira: 1200000, incurredOn: "2026-03-20", paidOn: "2026-08-15", notes: "Settled after the garnishee release (demo)." },
      { seedKey: "VEGA-LIT-15T:FEE:03", label: "Counsel's appearance fee — garnishee nisi (20 Mar 2026)", feeKind: "appearance_fee", amountNaira: 300000, incurredOn: "2026-03-20", paidOn: "2026-04-15", notes: "Per-appearance fee (demo)." },
      { seedKey: "VEGA-LIT-15T:FEE:04", label: "Disbursement — garnishee filing and service (illustrative)", feeKind: "disbursement", amountNaira: 150000, incurredOn: "2026-02-10", paidOn: "2026-02-11", notes: "Illustrative demo transaction, NOT a verified statutory tariff." },
    ],
    trust: [
      { seedKey: "VEGA-LIT-15T:TRUST:01", type: "deposit", amountNaira: 41200000, description: "Garnishee release received INTO TRUST for the client — Arise enforcement recovery (demo). Client money is accounted for promptly and kept separate from the firm's own funds.", date: "2026-07-15", reference: "AEL-TR-001" },
      { seedKey: "VEGA-LIT-15T:TRUST:02", type: "transfer", amountNaira: 39600000, description: "Transfer to operating/client settlement — released to the client less the settled enforcement-phase fee per invoice (demo).", date: "2026-07-22", reference: "AEL-TR-002" },
      { seedKey: "VEGA-LIT-15T:TRUST:03", type: "withdrawal", amountNaira: 150000, description: "Client-attributed disbursement from trust — garnishee filing and service (illustrative demo).", date: "2026-02-11", reference: "AEL-TR-003" },
    ],
  },

  // ─── 15: the appellate matter (linked to 15T) ────────────────────────────
  {
    seedKey: "VEGA-LIT-15",
    title: "Bako Infrastructure Ltd v. Arise Energy Ltd (Court of Appeal, DEMO)",
    suitNumber: "CA/LAG/CV/0677/2026 (demo)",
    court: "Court of Appeal",
    judicialDivision: "Lagos Division",
    practiceArea: "Litigation",
    type: "Civil Litigation",
    stage: "Appeal",
    description:
      "Appeal by Bako Infrastructure Ltd (the judgment debtor) against the trial judgment and the related enforcement ruling in the parent matter (VEGA-LIT-15T). Our client Arise Energy Ltd is the RESPONDENT. Record compiled; briefs exchanged on a court timetable; the appellant's stay motion is listed with the appeal. Demo matter with fictional parties.",
    client: { name: "Arise Energy Ltd (DEMO)", email: "client.arise@demo.vega.pp-suite.test", phone: "+2340100000028" },
    assigned: ["partner", "associate", "paralegal"],
    presidingJudge: "Hon. Justices of the Court of Appeal (panel, demo)",
    opposingCounsel: "Sadiq, Ade & Co. (demo)",
    appeal: {
      parentSeedKey: "VEGA-LIT-15T",
      appealNumber: "CA/LAG/CV/0677/2026 (demo)",
      appealType: "final",
      whoAppealed: "opposing",
    },
    sittings: [
      {
        seedKey: "VEGA-LIT-15:ENDORSEMENT:01",
        sittingDate: "2026-08-14",
        category: "order",
        purpose: "Appeal mention",
        appearances: [`M. Sadiq for the Appellant`, `A. Ogunleye for the Respondent`],
        transpired: [
          "The appeal was entered in the Lagos Division registry. The appellant announced its motion for stay of execution pending appeal.",
          "The court directed the compilation and transmission of the record of appeal and fixed the briefs timetable.",
        ],
        ordered: ["Record of appeal to be compiled and transmitted within 60 days; briefs to be exchanged per the registry's timetable."],
        nextAdjourned: { date: "2026-10-22", purpose: "Report on the record and directions" },
      },
      {
        seedKey: "VEGA-LIT-15:ENDORSEMENT:02",
        sittingDate: "2026-10-22",
        category: "order",
        purpose: "Report on the record",
        appearances: [`M. Sadiq for the Appellant`, `K. Okonkwo for the Respondent`],
        transpired: [
          "The record of appeal was transmitted on 20 October 2026 (demo). The court confirmed the briefs timetable and noted the respondent's brief was already filed.",
        ],
        ordered: ["Appellant's brief within 30 days of service of the respondent's brief; reply within the rules; the stay motion to be listed with the substantive appeal."],
        nextAdjourned: { date: "2026-12-15", purpose: "Mention — stay motion listing" },
      },
      {
        seedKey: "VEGA-LIT-15:ENDORSEMENT:03",
        sittingDate: "2026-12-15",
        category: "appearance",
        purpose: "Mention — stay motion",
        appearances: [`M. Sadiq for the Appellant`, `K. Okonkwo for the Respondent`],
        transpired: [
          "Mention. The appellant's stay motion was listed with the substantive appeal for hearing on the fixed date; the respondent's brief had been filed on 8 December 2026.",
          "Counsel confirmed readiness for the February hearing.",
        ],
        nextAdjourned: { date: "2027-02-18", purpose: "Hearing — stay motion and substantive appeal" },
      },
    ],
    applications: [
      {
        seedKey: "VEGA-LIT-15:APPLICATION:01",
        party: "opposing",
        applicationType: "Motion for Stay of Execution pending appeal",
        description:
          "Appellant's motion for an order staying further execution of the trial judgment and the garnishee enforcement ruling pending the determination of the appeal, contending nugatory risk to the appellant.",
        filedOn: "2026-09-05",
        returnDate: "2027-02-18",
        note: "To be argued with the substantive appeal per the 15 December 2026 mention (demo).",
      },
      {
        seedKey: "VEGA-LIT-15:APPLICATION:02",
        party: "ours",
        applicationType: "Motion — consolidate the stay motion with the appeal",
        description:
          "Respondent's motion that the appellant's stay motion be heard together with the substantive appeal on the fixed February 2027 date, to avoid a second attendance on the same issues.",
        filedOn: "2026-11-20",
        returnDate: "2027-02-18",
        note: "Unopposed in principle at the December mention (demo).",
      },
    ],
    orders: [
      {
        seedKey: "VEGA-LIT-15:ORDER:01",
        orderType: "Record-of-appeal directions",
        description:
          "Ordered: the record of appeal to be compiled and transmitted within 60 days of 14 August 2026; briefs to be exchanged per the registry timetable; the stay motion to be listed with the appeal.",
        madeOn: "2026-08-14",
        linkedSittingSeedKey: "VEGA-LIT-15:ENDORSEMENT:01",
        deadline: { date: "2026-10-13", source: "verbatim", windowDays: 60, counting: "days" },
        compliedOn: "2026-10-20",
        note: "Transmission completed 20 October 2026 (demo) — recorded as compliance with the directions.",
      },
    ],
    notes: [
      {
        seedKey: "VEGA-LIT-15:NOTE:01",
        title: "Review of the notice and grounds of appeal",
        content:
          "The appellant's three grounds (demo) attack the interest computation and the enforcement ruling; none attacks the principal finding, which rests on the debtor's own certified works certificates. The respondent's brief holds the principal point as the anchor.",
        author: "associate",
        date: "2026-09-14",
      },
      {
        seedKey: "VEGA-LIT-15:NOTE:02",
        title: "Strategy note — respondent's brief and the stay",
        content:
          "On the stay: the debt has been PARTLY satisfied by the garnishee release, which weakens the nugatory argument. The brief invites the court to treat the stay motion as academic on the released sum. Authorities to be verified before filing.",
        author: "partner",
        date: "2026-11-25",
      },
      {
        seedKey: "VEGA-LIT-15:NOTE:03",
        title: "Post-mention client update",
        content:
          "Client informed: hearing fixed for 18 February 2027 (stay motion + substantive appeal). The respondent's brief is filed; the appellant's brief is due in January. Enforcement balance computation continues in the parent matter.",
        author: "associate",
        date: "2026-12-16",
      },
    ],
    tasks: [
      {
        seedKey: "VEGA-LIT-15:TASK:01",
        title: "Compile the record of appeal",
        description: "Assemble the trial record, pleadings, judgment and enforcement rulings; transmit within the 60-day window.",
        assignee: "paralegal",
        dueDate: "2026-10-13",
        status: "done",
        priority: "high",
        doneAt: "2026-10-20",
        checklist: ["Record compiled", "Registry fees (illustrative) paid", "Transmitted"],
      },
      {
        seedKey: "VEGA-LIT-15:TASK:02",
        title: "File the respondent's brief",
        description: "Draft, verify authorities, file and serve the respondent's brief.",
        assignee: "associate",
        dueDate: "2026-12-10",
        status: "done",
        priority: "high",
        doneAt: "2026-12-08",
      },
      {
        seedKey: "VEGA-LIT-15:TASK:03",
        title: "Monitor the appellant's brief",
        description: "Diary the appellant's brief window; obtain and review on filing.",
        assignee: "paralegal",
        dueDate: "2027-01-19",
        status: "in-progress",
        priority: "medium",
      },
      {
        seedKey: "VEGA-LIT-15:TASK:04",
        title: "Prepare counsel's oral argument note",
        description: "Argument note for the February hearing: principal-point anchor first; stay addressed as academic on the released sum.",
        assignee: "partner",
        dueDate: "2027-02-10",
        status: "pending",
        priority: "high",
      },
      {
        seedKey: "VEGA-LIT-15:TASK:05",
        title: "Follow up registry processing of the hearing notices",
        description: "Confirm hearing notices issued to all parties for 18 February 2027.",
        assignee: "paralegal",
        dueDate: "2027-01-29",
        status: "pending",
        priority: "low",
      },
    ],
    extraEvents: [
      {
        seedKey: "VEGA-LIT-15:EVENT:01",
        title: "Brief filing deadline — appellant's brief (Arise appeal, demo)",
        type: "Filing Deadline",
        date: "2027-01-19",
        description: "The appellant's 30-day brief window from service of the respondent's brief expires.",
        court: "Court of Appeal",
      },
    ],
    documents: [
      {
        seedKey: "VEGA-LIT-15:DOCUMENT:01",
        title: "Record of Appeal (Arise appeal, demo)",
        documentType: "notice_of_appeal",
        dateFiled: "2026-10-20",
        courtProcess: true,
        doc: {
          intro: "Compiled record of appeal transmitted to the Court of Appeal, Lagos Division.",
          paragraphs: [
            "The record contains the pleadings, the trial judgment, the enforcement rulings and the notices of appeal.",
            "Compiled per the 14 August 2026 directions within the transmission window.",
          ],
          exhibitRefs: ["Record pages 1–412 (demo pagination)"],
        },
      },
      {
        seedKey: "VEGA-LIT-15:DOCUMENT:02",
        title: "Notice and Grounds of Appeal (filed by the Appellant, demo)",
        documentType: "grounds_of_appeal",
        dateFiled: "2026-07-28",
        courtProcess: true,
        doc: {
          intro: "The appellant's notice and grounds of appeal against the judgment and the enforcement ruling (received process).",
          paragraphs: [
            "Ground 1: the interest computation was not supported by pleaded evidence [appellant's framing, demo].",
            "Ground 2: the garnishee order absolute was made without a debit-check hearing.",
            "Ground 3: the refusal of stay occasioned a miscarriage of justice [appellant's framing, demo].",
          ],
        },
      },
      {
        seedKey: "VEGA-LIT-15:DOCUMENT:03",
        title: "Respondent's Brief (Arise appeal, demo)",
        documentType: "respondents_brief",
        dateFiled: "2026-12-08",
        courtProcess: true,
        doc: {
          intro: "Respondent's brief for Arise Energy Ltd, opposing the appeal and the stay.",
          paragraphs: [
            "The principal finding rests on the appellant's own certified works certificates and is unchallenged by any ground.",
            "The partial satisfaction by garnishee release renders the stay academic on the released sum.",
          ],
          grounds: ["The appeal is academic on the released sum [AUTHORITY TO BE VERIFIED].", "No arguable ground discloses on the record."],
        },
      },
      {
        seedKey: "VEGA-LIT-15:DOCUMENT:04",
        title: "Motion for Stay of Execution (Appellant, demo)",
        documentType: "stay_of_execution",
        dateFiled: "2026-09-05",
        courtProcess: true,
        doc: {
          intro: "The appellant's motion for stay of execution pending appeal (received process).",
          affidavitParagraphs: [
            "That the appeal is not frivolous and execution would render it nugatory (appellant's assertion, demo).",
          ],
        },
      },
    ],
    fees: [
      { seedKey: "VEGA-LIT-15:FEE:01", label: "Professional fee — appellate phase (record + briefs)", feeKind: "professional_fee", amountNaira: 2500000, incurredOn: "2026-08-20", paidOn: "2026-10-05", notes: "Phase billing (demo)." },
      { seedKey: "VEGA-LIT-15:FEE:02", label: "Professional fee — hearing phase", feeKind: "professional_fee", amountNaira: 2500000, incurredOn: "2026-12-15", notes: "Incurred; outstanding until judgment on the appeal (demo)." },
      { seedKey: "VEGA-LIT-15:FEE:03", label: "Counsel's appearance fee — mention (15 Dec 2026)", feeKind: "appearance_fee", amountNaira: 400000, incurredOn: "2026-12-15", notes: "Incurred; outstanding (demo)." },
      { seedKey: "VEGA-LIT-15:FEE:04", label: "Disbursement — record compilation and registry fees (illustrative)", feeKind: "disbursement", amountNaira: 210000, incurredOn: "2026-10-12", paidOn: "2026-10-13", notes: "Illustrative demo transaction, NOT a verified statutory tariff." },
    ],
    trust: [
      { seedKey: "VEGA-LIT-15:TRUST:01", type: "deposit", amountNaira: 5600000, description: "Client funds received into trust — Arise appeal defence (demo).", date: "2026-08-18", reference: "AEL-AP-001" },
      { seedKey: "VEGA-LIT-15:TRUST:02", type: "transfer", amountNaira: 3120000, description: "Transfer to operating funds — settled appellate phase-1 fee and reimbursed record disbursements (demo).", date: "2026-10-10", reference: "AEL-AP-002" },
      { seedKey: "VEGA-LIT-15:TRUST:03", type: "withdrawal", amountNaira: 210000, description: "Client-attributed disbursement from trust — record compilation (illustrative demo).", date: "2026-10-13", reference: "AEL-AP-003" },
    ],
  },

  // ─── 2026-12-27 extension round: the three remaining practice areas the
  //     demo brief requires (contracts, land, corporate compliance). Same
  //     procedural grammar, fictional parties, no case citations — every
  //     legal proposition is marked for verification by counsel. ───

  {
    seedKey: "VEGA-LIT-16",
    title: "Suncrest Fabrics Ltd v. Aegis Logistics Ltd (DEMO)",
    suitNumber: "LAG/HC/CV/3347/2026 (demo)",
    court: "High Court of Lagos State",
    judicialDivision: "Ikeja Judicial Division",
    practiceArea: "Litigation",
    type: "Commercial — Contract",
    stage: "Pleadings",
    description:
      "Breach of a two-year warehousing and distribution services agreement: wrongful termination mid-term, loss of stock and consequential losses. Relief sought: general and special damages, alternatively specific performance of the balance of the term. Demo matter with fictional parties.",
    client: { name: "Suncrest Fabrics Ltd (DEMO)", email: "client.suncrest@demo.vega.pp-suite.test", phone: "+2340100000031" },
    assigned: ["partner", "associate", "paralegal"],
    opposingCounsel: "N. Balogun Esq. for the Defendant",
    sittings: [
      {
        seedKey: "VEGA-LIT-16:ENDORSEMENT:01",
        sittingDate: "2026-11-06",
        category: "appearance",
        purpose: "Mention — appearance and service confirmation",
        appearances: ["C. Adeyemi Esq. with A. Ogunleye Esq. for the Claimant", "N. Balogun Esq. for the Defendant"],
        transpired: [
          "The claimant's originating processes were served on 22 October 2026 and the memorandum of appearance was filed within time (demo).",
          "Counsel confirmed the defendant's statement of defence is being settled and will be filed within the period allowed by the High Court Rules.",
        ],
        ordered: ["Defendant to file and serve its statement of defence and witness statement on oath within 21 days of today."],
        nextAdjourned: { date: "2026-12-04", purpose: "Case management conference" },
      },
      {
        seedKey: "VEGA-LIT-16:ENDORSEMENT:02",
        sittingDate: "2026-12-04",
        category: "order",
        purpose: "Case management conference",
        appearances: ["A. Ogunleye Esq. for the Claimant", "N. Balogun Esq. for the Defendant"],
        transpired: [
          "The defendant's statement of defence and witness statement were filed on 24 November 2026; the claimant confirmed a reply and a further witness statement are being prepared.",
          "Counsel explored settlement on the record; the court encouraged ADR while directing pre-trial timetables so the matter proceeds either way (demo).",
        ],
        ordered: [
          "Claimant to file reply and further witness statement within 14 days.",
          "Parties to file agreed joint case-management report before the next date.",
        ],
        costs: "Costs reserved.",
        nextAdjourned: { date: "2027-02-12", purpose: "Pre-trial conference and possible referral to court-connected mediation" },
      },
    ],
    applications: [
      {
        seedKey: "VEGA-LIT-16:APPLICATION:01",
        party: "ours",
        applicationType: "Motion for leave to amend the writ and statement of claim",
        description: "Amendment to plead the full course of dealing and the stock-loss schedule disclosed by late document exchange (demo).",
        filedOn: "2026-11-25",
        returnDate: "2026-12-04",
        linkedSittingSeedKey: "VEGA-LIT-16:ENDORSEMENT:02",
        decided: { on: "2026-12-04", outcome: "Granted — amendments deemed properly filed and served within 7 days." },
        note: "Unopposed; defendant granted liberty to re-file its defence if prejudiced (demo).",
      },
    ],
    orders: [
      {
        seedKey: "VEGA-LIT-16:ORDER:01",
        orderType: "Case management directions",
        description: "Timetable to pre-trial conference: reply within 14 days; joint case-management report; exchange of documentary exhibits.",
        madeOn: "2026-12-04",
        linkedSittingSeedKey: "VEGA-LIT-16:ENDORSEMENT:02",
        deadline: { date: "2026-12-18", source: "verbatim", windowDays: 14, counting: "days" },
        compliedOn: "2026-12-16",
        note: "Reply filed and served two days before the deadline (demo).",
      },
    ],
    notes: [
      { seedKey: "VEGA-LIT-16:NOTE:01", title: "Contract documents reviewed — SLA termination clause", content: "The distribution agreement's termination clause requires 90 days' notice and a full stock reconciliation at exit. The defendant gave 12 days' notice and no reconciliation (demo). Clause cited as clause 14.2 — AUTHORITATIVE TEXT TO BE VERIFIED against the executed agreement before reliance.", author: "associate", date: "2026-10-20" },
      { seedKey: "VEGA-LIT-16:NOTE:02", title: "Quantum — stock loss and margin evidence", content: "The stock-loss schedule is supported by the claimant's warehouse intake records; the margin claim needs an accountant's report. Instruct the client's finance team to produce audited figures before the pre-trial conference (demo).", author: "paralegal", date: "2026-11-28" },
    ],
    tasks: [
      { seedKey: "VEGA-LIT-16:TASK:01", title: "File and serve amended writ and statement of claim", description: "Per the 4 December 2026 amendment ruling — 7 days (demo).", assignee: "associate", dueDate: "2026-12-11", status: "done", priority: "high", doneAt: "2026-12-09" },
      { seedKey: "VEGA-LIT-16:TASK:02", title: "Prepare joint case-management report", description: "Coordinate the timetable with defence counsel and file before 12 February 2027 (demo).", assignee: "paralegal", dueDate: "2027-02-05", status: "in-progress", priority: "medium" },
      { seedKey: "VEGA-LIT-16:TASK:03", title: "Obtain accountant's report on margin losses", description: "Client's finance team to certify the margin figures; report to be exhibited at pre-trial (demo).", assignee: "partner", dueDate: "2027-01-30", status: "pending", priority: "high" },
    ],
    extraEvents: [
      { seedKey: "VEGA-LIT-16:EVENT:01", title: "Pre-trial conference — Suncrest v. Aegis", type: "hearing", date: "2027-02-12", description: "Pre-trial conference; possible referral to court-connected mediation (demo).", court: "High Court of Lagos State, Ikeja" },
    ],
    documents: [
      {
        seedKey: "VEGA-LIT-16:DOCUMENT:01",
        title: "Writ of Summons & Statement of Claim (Suncrest, demo)",
        documentType: "writ_of_summons",
        dateFiled: "2026-10-15",
        courtProcess: true,
        doc: {
          intro: "Claim for breach of a warehousing and distribution services agreement, damages and interest.",
          paragraphs: [
            "The claimant and the defendant executed a two-year warehousing and distribution agreement on 1 March 2025 (demo).",
            "The defendant terminated the agreement by 12 days' notice on 5 September 2026, contrary to the 90-day notice requirement, and released the claimant's stock without a reconciliation.",
            "The claimant has suffered loss of stock, disruption of supply contracts and consequential losses particularised in the schedule.",
          ],
          reliefs: [
            "General damages for breach of contract.",
            "Special damages per the stock-loss schedule (as certified at trial).",
            "Alternatively, specific performance of the unexpired term of the agreement.",
            "Pre- and post-judgment interest at the court rate.",
          ],
          exhibitRefs: ["Exhibit S1 — Distribution agreement (demo)", "Exhibit S2 — Termination notice (demo)", "Exhibit S3 — Stock-loss schedule (demo)"],
        },
      },
      {
        seedKey: "VEGA-LIT-16:DOCUMENT:02",
        title: "Amended Statement of Claim (Suncrest, demo)",
        documentType: "amended_statement_of_claim",
        dateFiled: "2026-12-09",
        courtProcess: true,
        doc: {
          intro: "Amended statement of claim pleading the full course of dealing and the certified stock-loss schedule per the amendment ruling.",
          paragraphs: [
            "Amendment pursuant to the ruling of 4 December 2026 granting leave (demo).",
            "Paragraphs 8–14 plead the monthly reconciliation reports exchanged under clause 9 of the agreement.",
          ],
        },
      },
    ],
    fees: [
      { seedKey: "VEGA-LIT-16:FEE:01", label: "Professional fee — pleadings phase", feeKind: "professional_fee", amountNaira: 2000000, incurredOn: "2026-10-12", paidOn: "2026-11-02", notes: "Phase billing (demo)." },
      { seedKey: "VEGA-LIT-16:FEE:02", label: "Counsel's appearance fee — CMC (4 Dec 2026)", feeKind: "appearance_fee", amountNaira: 350000, incurredOn: "2026-12-04", paidOn: "2026-12-15", notes: "Per-appearance fee (demo)." },
      { seedKey: "VEGA-LIT-16:FEE:03", label: "Disbursement — filing fees (illustrative)", feeKind: "disbursement", amountNaira: 150000, incurredOn: "2026-10-15", paidOn: "2026-10-15", notes: "Illustrative demo transaction, NOT a verified statutory tariff." },
    ],
    trust: [
      { seedKey: "VEGA-LIT-16:TRUST:01", type: "deposit", amountNaira: 3500000, description: "Client funds received into trust — Suncrest contract breach claim (demo).", date: "2026-10-10", reference: "SFL-TR-001" },
      { seedKey: "VEGA-LIT-16:TRUST:02", type: "transfer", amountNaira: 2150000, description: "Transfer to operating funds — settled pleadings-phase fee and filing disbursements (demo).", date: "2026-11-05", reference: "SFL-TR-002" },
    ],
  },

  {
    seedKey: "VEGA-LIT-17",
    title: "Adeyemi Family Trust v. Odutola & 2 Ors (DEMO)",
    suitNumber: "LAG/HC/CV/2871/2026 (demo)",
    court: "High Court of Lagos State",
    judicialDivision: "Lagos Judicial Division",
    practiceArea: "Litigation",
    type: "Land & Property",
    stage: "Pleadings",
    description:
      "Declaration of title to family land, injunction and trespass damages over a parcel in the family's holding: competing allotment claims by descendants. Registered survey plan and certified register extracts anchor the claim. Demo matter with fictional parties.",
    client: { name: "Adeyemi Family Trust (DEMO)", email: "client.adeyemi@demo.vega.pp-suite.test", phone: "+2340100000032" },
    assigned: ["partner", "associate", "paralegal"],
    opposingCounsel: "T. Fashola Esq. for the Defendants",
    sittings: [
      {
        seedKey: "VEGA-LIT-17:ENDORSEMENT:01",
        sittingDate: "2026-11-19",
        category: "appearance",
        purpose: "Mention — pleadings timetable",
        appearances: ["K. Okonkwo Esq. for the Claimant", "T. Fashola Esq. for the Defendants"],
        transpired: [
          "All defendants were served; the 1st and 2nd defendants filed statements of defence, the 3rd defendant is yet to file (demo).",
          "The claimant flagged the need for a surveyor to locate the disputed beacon on the land in open court.",
        ],
        ordered: ["3rd defendant to file within 14 days; parties to exchange surveyor's reports before the next date."],
        nextAdjourned: { date: "2027-01-15", purpose: "Case management — survey beacon verification" },
      },
      {
        seedKey: "VEGA-LIT-17:ENDORSEMENT:02",
        sittingDate: "2026-12-18",
        category: "adjournment",
        purpose: "Case management — survey beacon verification",
        appearances: ["K. Okonkwo Esq. for the Claimant", "T. Fashola Esq. for the 1st and 2nd Defendants"],
        transpired: [
          "The 3rd defendant's statement of defence was filed on 4 December 2026 (demo).",
          "The claimant's licensed surveyor produced a beacon report locating the disputed pillars against the registered survey plan; the defendants' surveyor requires two weeks to respond.",
          "The court directed that both surveyors attend the next date for a joint inspection protocol.",
        ],
        ordered: ["Defendants' surveyor report within 14 days; joint inspection of beacons to be agreed between surveyors."],
        costs: "₦100,000 costs to the claimant for the adjournment caused by the defendants' late filing (illustrative demo).",
        nextAdjourned: { date: "2027-02-26", purpose: "Report on beacon inspection and further directions" },
      },
    ],
    applications: [
      {
        seedKey: "VEGA-LIT-17:APPLICATION:01",
        party: "ours",
        applicationType: "Motion for injunction pending trial",
        description: "Restraining further construction and alienation of the disputed parcel pending trial (demo).",
        filedOn: "2026-10-30",
        returnDate: "2026-11-19",
        linkedSittingSeedKey: "VEGA-LIT-17:ENDORSEMENT:01",
        decided: { on: "2026-11-19", outcome: "Granted — parties to maintain the status quo as at 30 October 2026 pending trial." },
        note: "Interim order recorded; the substantive injunction rides on the pleadings (demo).",
      },
    ],
    orders: [
      {
        seedKey: "VEGA-LIT-17:ORDER:01",
        orderType: "Order of injunction (status quo)",
        description: "Interim injunction maintaining the status quo on the disputed parcel pending trial (demo).",
        madeOn: "2026-11-19",
        linkedSittingSeedKey: "VEGA-LIT-17:ENDORSEMENT:01",
        note: "Served on all defendants with the certified enrolment of order.",
      },
    ],
    notes: [
      { seedKey: "VEGA-LIT-17:NOTE:01", title: "Title documents — family register and plan", content: "The trust holds the registered survey plan (2021) and minutes of the family meeting that created the trust. The defendants rely on a 2019 deed of assent over the same parcel — obtain a certified copy from the land registry to compare survey coordinates (demo).", author: "associate", date: "2026-10-24" },
      { seedKey: "VEGA-LIT-17:NOTE:02", title: "Witnesses — boundary testimony", content: "Two elder family members can testify to the boundary pillars' placement since 1998; both are elderly — record their statements early and front-load them (demo).", author: "paralegal", date: "2026-11-22" },
    ],
    tasks: [
      { seedKey: "VEGA-LIT-17:TASK:01", title: "Obtain certified copy of defendants' 2019 deed", description: "Land registry search and certified true copy of the deed of assent (demo).", assignee: "paralegal", dueDate: "2027-01-09", status: "in-progress", priority: "high" },
      { seedKey: "VEGA-LIT-17:TASK:02", title: "Record witness statements of the two elders", description: "Front-load before trial; statements must be sworn (demo).", assignee: "associate", dueDate: "2027-01-22", status: "pending", priority: "medium" },
      { seedKey: "VEGA-LIT-17:TASK:03", title: "Agree joint beacon inspection protocol", description: "Coordinate with defence surveyor for the joint inspection before 26 February 2027 (demo).", assignee: "paralegal", dueDate: "2027-02-12", status: "pending", priority: "medium" },
    ],
    extraEvents: [
      { seedKey: "VEGA-LIT-17:EVENT:01", title: "Joint beacon inspection — Adeyemi land", type: "inspection", date: "2027-02-05", description: "Surveyors' joint inspection of the disputed beacons (demo).", court: "Site — Lekki family land (demo)" },
    ],
    documents: [
      {
        seedKey: "VEGA-LIT-17:DOCUMENT:01",
        title: "Writ of Summons & Statement of Claim (Adeyemi, demo)",
        documentType: "writ_of_summons",
        dateFiled: "2026-10-16",
        courtProcess: true,
        doc: {
          intro: "Claim for declaration of title, injunction and damages for trespass in respect of family land held in trust.",
          paragraphs: [
            "The claimant trust holds the family's parcel under a registered survey plan and family minutes of 2021 (demo).",
            "The defendants entered, cleared and began construction on the parcel without the trust's consent and purporting to rely on a later assent deed.",
          ],
          reliefs: [
            "Declaration that the claimant trust is entitled to a statutory right of occupancy over the parcel.",
            "Perpetual injunction restraining the defendants from the parcel.",
            "General damages for trespass.",
          ],
          exhibitRefs: ["Exhibit A1 — Registered survey plan (2021) (demo)", "Exhibit A2 — Family minutes creating the trust (demo)", "Exhibit A3 — Photographs of construction (demo)"],
        },
      },
      {
        seedKey: "VEGA-LIT-17:DOCUMENT:02",
        title: "Claimant's Surveyor Report (Adeyemi, demo)",
        documentType: "expert_report",
        dateFiled: "2026-12-11",
        doc: {
          intro: "Report of the claimant's licensed surveyor locating the disputed beacons against the registered plan.",
          paragraphs: [
            "The beacons described in the 2021 registered survey were located on the ground and are consistent with the trust's holding (demo).",
            "The defendants' fenced area encroaches approximately 11 metres beyond beacon MB-7 as demarcated (demo).",
          ],
          exhibitRefs: ["Exhibit A4 — Beacon observation sheet (demo)"],
        },
      },
    ],
    fees: [
      { seedKey: "VEGA-LIT-17:FEE:01", label: "Professional fee — pleadings and injunction phase", feeKind: "professional_fee", amountNaira: 2500000, incurredOn: "2026-10-28", paidOn: "2026-11-18", notes: "Phase billing (demo)." },
      { seedKey: "VEGA-LIT-17:FEE:02", label: "Counsel's appearance fee — case management (18 Dec 2026)", feeKind: "appearance_fee", amountNaira: 350000, incurredOn: "2026-12-18", notes: "Incurred; outstanding (demo)." },
      { seedKey: "VEGA-LIT-17:FEE:03", label: "Disbursement — licensed surveyor's report (illustrative)", feeKind: "disbursement", amountNaira: 450000, incurredOn: "2026-12-05", paidOn: "2026-12-08", notes: "Illustrative demo transaction, NOT a verified statutory tariff." },
    ],
    trust: [
      { seedKey: "VEGA-LIT-17:TRUST:01", type: "deposit", amountNaira: 4500000, description: "Client funds received into trust — Adeyemi family land claim (demo).", date: "2026-10-25", reference: "AFT-TR-001" },
      { seedKey: "VEGA-LIT-17:TRUST:02", type: "withdrawal", amountNaira: 450000, description: "Client-attributed disbursement from trust — surveyor's report fee (illustrative demo).", date: "2026-12-08", reference: "AFT-TR-002" },
      { seedKey: "VEGA-LIT-17:TRUST:03", type: "transfer", amountNaira: 2500000, description: "Transfer to operating funds — settled pleadings and injunction phase fee (demo).", date: "2026-11-20", reference: "AFT-TR-003" },
    ],
  },

  {
    seedKey: "VEGA-LIT-18",
    title: "In re Halden Industries Ltd (DEMO)",
    suitNumber: "FHC/ABJ/CS/1152/2026 (demo)",
    court: "Federal High Court",
    judicialDivision: "Abuja Judicial Division",
    practiceArea: "Litigation",
    type: "Corporate & Compliance",
    stage: "Interlocutory",
    description:
      "Shareholder-originated petition for rectification of the company's register of members and directions on outstanding statutory annual returns: filings made in the company's name were never lodged with the Corporate Affairs Commission. Demo matter with fictional parties.",
    client: { name: "Mrs. Ifeoma Adeleke (DEMO shareholder)", email: "client.halden@demo.vega.pp-suite.test", phone: "+2340100000033" },
    assigned: ["partner", "associate"],
    opposingCounsel: "G. Iloabachie Esq. for the Company & the Commission (notices only)",
    sittings: [
      {
        seedKey: "VEGA-LIT-18:ENDORSEMENT:01",
        sittingDate: "2026-10-22",
        category: "ruling",
        purpose: "Ruling — originating motion (rectification)",
        appearances: ["A. Ogunleye Esq. for the Applicant", "G. Iloabachie Esq. for the 1st Respondent (Company)"],
        transpired: [
          "The court confirmed service on the company and the Corporate Affairs Commission and that no contrary affidavit was filed by the Commission (demo).",
          "The company's counsel conceded the share allotment resolution of 14 May 2025 was adopted but not filed, and undertook to regularise the annual returns.",
        ],
        ordered: [
          "Register of members to be rectified to reflect the applicant's 15% shareholding as at 14 May 2025 (demo).",
          "Company to file all outstanding annual returns within 60 days and file evidence of compliance.",
        ],
        nextAdjourned: { date: "2027-01-28", purpose: "Report on compliance with the rectification order" },
      },
      {
        seedKey: "VEGA-LIT-18:ENDORSEMENT:02",
        sittingDate: "2026-12-10",
        category: "other",
        purpose: "Compliance report / further directions",
        appearances: ["A. Ogunleye Esq. for the Applicant", "G. Iloabachie Esq. for the 1st Respondent (Company)"],
        transpired: [
          "The company filed the rectified register extract on 21 November 2026; annual returns for two of three outstanding years were lodged, the third is in process (demo).",
          "The applicant accepted the filings as made; counsel agreed a final compliance date instead of further directions.",
        ],
        ordered: ["Company to complete the final outstanding annual return within 45 days and file evidence; matter may be exited on filing."],
        costs: "₦150,000 costs to the applicant (illustrative demo).",
        nextAdjourned: { date: "2027-03-03", purpose: "Final compliance report / exit" },
      },
    ],
    applications: [
      {
        seedKey: "VEGA-LIT-18:APPLICATION:01",
        party: "ours",
        applicationType: "Originating motion — rectification of register of members",
        description: "Rectification of the register of members and directions on statutory annual-returns compliance (demo).",
        filedOn: "2026-09-18",
        returnDate: "2026-10-22",
        linkedSittingSeedKey: "VEGA-LIT-18:ENDORSEMENT:01",
        decided: { on: "2026-10-22", outcome: "Granted in terms — rectification ordered; compliance directions issued." },
        note: "Unopposed by the Commission; company's concession recorded (demo).",
      },
    ],
    orders: [
      {
        seedKey: "VEGA-LIT-18:ORDER:01",
        orderType: "Rectification order",
        description: "Register of members rectified to reflect the applicant's shareholding; statutory returns to be completed (demo).",
        madeOn: "2026-10-22",
        linkedSittingSeedKey: "VEGA-LIT-18:ENDORSEMENT:01",
        deadline: { date: "2026-12-21", source: "verbatim", windowDays: 60, counting: "days" },
        note: "Two of three outstanding returns lodged; the final return rides on the 10 December 2026 direction.",
      },
    ],
    notes: [
      { seedKey: "VEGA-LIT-18:NOTE:01", title: "Evidence — allotment resolution and share certificates", content: "The client holds a signed allotment resolution (14 May 2025) and an unissued certificate letter. The company's register omits her entry. Commission filings confirm no Form CAC 2/3 was ever lodged for the allotment (demo). Statutory references TO BE VERIFIED against the current Companies Act before reliance.", author: "associate", date: "2026-09-20" },
      { seedKey: "VEGA-LIT-18:NOTE:02", title: "Jurisdiction — companies matters", content: "The petition was filed at the Federal High Court in line with the exclusive jurisdiction of the Federal High Court over companies matters. Confirm the current statutory provision number on the face of the motion before the compliance hearing (demo).", author: "partner", date: "2026-09-22" },
    ],
    tasks: [
      { seedKey: "VEGA-LIT-18:TASK:01", title: "Verify rectified register extract", description: "Compare the Commission-certified extract against the order's shareholding schedule (demo).", assignee: "associate", dueDate: "2026-11-28", status: "done", priority: "high", doneAt: "2026-11-26" },
      { seedKey: "VEGA-LIT-18:TASK:02", title: "Track final annual return", description: "Company counsel to share the lodgement receipt for the last outstanding year; diary for 3 March 2027 compliance report (demo).", assignee: "associate", dueDate: "2027-02-20", status: "in-progress", priority: "medium" },
      { seedKey: "VEGA-LIT-18:TASK:03", title: "Update client on costs award", description: "Letter to the client on the 10 December 2026 costs and the exit path (demo).", assignee: "associate", dueDate: "2027-01-15", status: "pending", priority: "low" },
    ],
    extraEvents: [
      { seedKey: "VEGA-LIT-18:EVENT:01", title: "Final compliance report — In re Halden Industries", type: "hearing", date: "2027-03-03", description: "Final compliance report and possible exit (demo).", court: "Federal High Court, Abuja" },
    ],
    documents: [
      {
        seedKey: "VEGA-LIT-18:DOCUMENT:01",
        title: "Originating Motion + Affidavit (Halden, demo)",
        documentType: "originating_motion",
        dateFiled: "2026-09-18",
        courtProcess: true,
        doc: {
          intro: "Originating motion for rectification of the register of members and directions on statutory annual returns.",
          affidavitParagraphs: [
            "That I hold an allotment resolution dated 14 May 2025 issued in my favour by the company (demo).",
            "That the company's register of members does not record my shareholding and no statutory form was lodged for the allotment.",
            "That the company's annual returns are outstanding for three consecutive years (demo).",
          ],
          reliefs: [
            "Rectification of the register of members to reflect the applicant's shareholding.",
            "Directions compelling completion of all outstanding statutory annual returns.",
            "Such further orders as the court deems fit.",
          ],
        },
      },
      {
        seedKey: "VEGA-LIT-18:DOCUMENT:02",
        title: "Commission-certified Register Extract (Halden, demo)",
        documentType: "certified_extract",
        dateFiled: "2026-11-21",
        doc: {
          intro: "Commission-certified extract of the rectified register of members produced in compliance with the order of 22 October 2026.",
          paragraphs: ["The extract records the applicant's 15% shareholding as directed (demo)."],
        },
      },
    ],
    fees: [
      { seedKey: "VEGA-LIT-18:FEE:01", label: "Professional fee — petition and compliance phase", feeKind: "professional_fee", amountNaira: 1800000, incurredOn: "2026-09-15", paidOn: "2026-10-30", notes: "Phase billing (demo)." },
      { seedKey: "VEGA-LIT-18:FEE:02", label: "Counsel's appearance fee — rulings (22 Oct, 10 Dec 2026)", feeKind: "appearance_fee", amountNaira: 550000, incurredOn: "2026-12-10", notes: "Two appearances, incurred; outstanding (demo)." },
      { seedKey: "VEGA-LIT-18:FEE:03", label: "Disbursement — certified register extract (illustrative)", feeKind: "disbursement", amountNaira: 90000, incurredOn: "2026-11-18", paidOn: "2026-11-18", notes: "Illustrative demo transaction, NOT a verified statutory tariff." },
    ],
    trust: [
      { seedKey: "VEGA-LIT-18:TRUST:01", type: "deposit", amountNaira: 2600000, description: "Client funds received into trust — Halden rectification petition (demo).", date: "2026-09-14", reference: "HIL-TR-001" },
      { seedKey: "VEGA-LIT-18:TRUST:02", type: "transfer", amountNaira: 1890000, description: "Transfer to operating funds — settled petition-phase fee and disbursements (demo).", date: "2026-11-03", reference: "HIL-TR-002" },
    ],
  },
];

export default VEGA_LITIGATION_PORTFOLIO;
