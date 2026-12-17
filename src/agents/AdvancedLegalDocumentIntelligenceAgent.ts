
import { GoogleGenAI, Type, Schema } from "@google/genai";
import { AldiaFullReport, AldiaTransmissionDisclosure, FileDetails, ProcessAnalysis } from '../types';
import { getGeminiApiKey, stripPIIWithReport, toPersistablePiiReport, AI_CONFIG } from '../utils/aiUtils';

// --- Types for the Orchestrator ---

export type { AldiaFullReport, AldiaTransmissionDisclosure, ProcessAnalysis } from '../types';

export interface AnalyzableDocument {
  title: string;
  content?: string;
  file?: FileDetails;
}

export interface ProcessPosture {
  originatingProcess?: string;
  /** 2026-12-12 (the four-chunk Applications & Orders brief): the
   * instrument label the user RECORDED on an Applications & Orders row
   * ('Motion on Notice', 'Order', 'Ruling', …) — the filed-process
   * analysis mandate below fires on it. */
  filedProcess?: string;
}

// --- Schemas ---

const analysisSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    summary: {
      type: Type.STRING,
      description: "A professional executive summary of the document."
    },
    riskAnalysis: {
      type: Type.OBJECT,
      properties: {
        legalRisk: { type: Type.INTEGER, description: "Score 1-10" },
        commercialRisk: { type: Type.INTEGER, description: "Score 1-10" },
        complianceRisk: { type: Type.INTEGER, description: "Score 1-10" },
        operationalRisk: { type: Type.INTEGER, description: "Score 1-10" },
        overallRiskScore: { type: Type.INTEGER, description: "Weighted average 1-10" },
        justification: { type: Type.STRING, description: "Why this score was given." },
        highRiskClauses: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              clause: { type: Type.STRING },
              summary: { type: Type.STRING }
            },
            required: ['clause', 'summary']
          }
        }
      },
      required: ['legalRisk', 'commercialRisk', 'complianceRisk', 'operationalRisk', 'overallRiskScore', 'justification', 'highRiskClauses']
    },
    extractedMetadata: {
      type: Type.OBJECT,
      properties: {
        contractType: { type: Type.STRING },
        partiesInvolved: { type: Type.ARRAY, items: { type: Type.STRING } },
        effectiveDate: { type: Type.STRING, description: "YYYY-MM-DD or null" },
        expirationDate: { type: Type.STRING, description: "YYYY-MM-DD or null" },
        autoRenewalDate: { type: Type.STRING, description: "YYYY-MM-DD or null" },
        governingLaw: { type: Type.STRING },
        jurisdiction: { type: Type.STRING },
        opposingCounselInfo: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING },
              firmName: { type: Type.STRING },
              phone: { type: Type.STRING },
              email: { type: Type.STRING },
              address: { type: Type.STRING }
            }
          },
          description: "Extract opposing counsel/opposing party contact details if present in the document"
        }
      },
      required: ['contractType', 'partiesInvolved', 'effectiveDate', 'expirationDate', 'autoRenewalDate', 'governingLaw', 'jurisdiction']
    },
    dataProtection: {
      type: Type.OBJECT,
      properties: {
        overallRiskLevel: { type: Type.STRING, enum: ['Low', 'Medium', 'High'] },
        identifiedPii: { type: Type.ARRAY, items: { type: Type.STRING } },
        findings: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              risk: { type: Type.STRING },
              recommendation: { type: Type.STRING }
            }
          }
        }
      },
      required: ['overallRiskLevel', 'identifiedPii', 'findings']
    },
    processAnalysis: {
      type: Type.OBJECT,
      properties: {
        detectedProcessType: {
          type: Type.STRING,
          enum: ['writ_of_summons', 'originating_summons', 'matrimonial_petition', 'charge_sheet', 'notice_of_appeal', 'application', 'order', 'ruling', 'judgment', 'other'],
        },
        suitOrChargeNumber: { type: Type.STRING },
        courtAndDivision: { type: Type.STRING },
        presidingJudgeOrMagistrate: { type: Type.STRING },
        parties: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING },
              role: { type: Type.STRING, description: 'claimant/plaintiff, defendant, petitioner, respondent, prosecution, accused, etc.' },
            },
            required: ['name', 'role'],
          },
        },
        keyDates: {
          type: Type.OBJECT,
          properties: {
            filingDate: { type: Type.STRING, description: 'YYYY-MM-DD or null' },
            returnDate: { type: Type.STRING, description: 'YYYY-MM-DD or null' },
            hearingDate: { type: Type.STRING, description: 'YYYY-MM-DD or null' },
            arraignmentDate: { type: Type.STRING, description: 'YYYY-MM-DD or null' },
            serviceDate: { type: Type.STRING, description: 'YYYY-MM-DD or null' },
          },
        },
        coreClaimsOrCountsSummary: { type: Type.STRING, description: 'Claims (civil) or counts/charges (criminal) in 2-4 sentences.' },
        jurisdictionFlags: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              issue: { type: Type.STRING },
              basis: { type: Type.STRING },
              severity: { type: Type.STRING, enum: ['low', 'medium', 'high'] },
            },
            required: ['issue', 'basis', 'severity'],
          },
        },
        recommendedNextSteps: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              action: { type: Type.STRING },
              rationale: { type: Type.STRING },
              deadline: { type: Type.STRING, description: 'YYYY-MM-DD or null' },
            },
            required: ['action', 'rationale'],
          },
        },
      },
      required: ['detectedProcessType', 'suitOrChargeNumber', 'courtAndDivision', 'parties', 'coreClaimsOrCountsSummary', 'jurisdictionFlags', 'recommendedNextSteps'],
    },
  },
  required: ['summary', 'riskAnalysis', 'extractedMetadata', 'dataProtection']
};

const getSystemPrompt = (isProperty?: boolean, posture?: ProcessPosture) => `You are ALDIA (Advanced Legal Document Intelligence Agent), the Orchestrator for PracticePro Nigeria.
Your role is to coordinate a multi-agent analysis of the provided ${isProperty ? 'property' : 'legal'} document.

You must emulate the output of three distinct sub-agents:

1. **The Analyst (Core):** Extract metadata (Parties, Dates, Governing Law) and write an Executive Summary.
   - If the document contains opposing counsel or opposing party contact information, extract it in the opposingCounselInfo field.
2. **The Risk Auditor:** Analyze clauses for Legal, Commercial, and Compliance risks. Assign scores (1-10).
3. **The Privacy Shield:** Scan specifically for Nigerian PII (NIN, BVN, Phone Numbers) and assess compliance with the Nigeria Data Protection Act (NDPA).

${posture?.originatingProcess ? `
ADDITIONAL MANDATE — Originating Process analysis. The user identified this instrument as **${posture.originatingProcess}**. Populate processAnalysis and tailor jurisdictionFlags and recommendedNextSteps to the visible instrument and applicable Nigerian procedure.

- Writ of Summons / civil and land claims: assess commencement, jurisdiction and venue as issues for counsel to verify; consider defence and preliminary-objection sequencing, response steps, and whether interim injunctive relief warrants review.
- Originating Summons: identify the question and relief sought, affidavit posture, and appearance/response steps.
- Matrimonial petition: identify jurisdictional facts, pleaded grounds and reliefs (including custody, maintenance, or property division); outline answer/cross-petition steps.
- Charge Sheet: extract counts and particulars, identify court-jurisdiction issues for counsel to verify, and summarize arraignment, plea, bail, and immediate defence steps.
- Notice of Appeal: identify the decision, appellate court and record/filing steps apparent from the document.
- Other: tailor key issues and immediate steps to the instrument.

Do not give a definitive jurisdiction ruling, invent statutory or procedural deadlines, or guarantee outcomes. Treat flags as preliminary issue-spotting for a Nigerian lawyer to verify against current authoritative sources; if the document does not establish a fact or rule, say it is unknown or unverifiable. Recommendations require human review and approval.` : ''}
${posture?.filedProcess ? `
ADDITIONAL MANDATE — Filed-process analysis (Applications & Orders). The user recorded this instrument on a live matter as **${posture.filedProcess}**. Populate processAnalysis for the filed process:

- **Classify what the document actually is** — an application/motion, an order, a ruling, a judgment, or another court process — in detectedProcessType. If it differs from the recorded label, say so plainly in coreClaimsOrCountsSummary; the record's own label always wins in the UI.
- **Extract the court and division, the suit/charge number, the parties with their roles, and the KEY DATES the document states** — the filing/order date, the return or hearing date, and any response or compliance window it states (keyDates).
- **Assess the response timing** in recommendedNextSteps: the steps the document calls for — a counter-affidavit, a reply, a written address, an objection, compliance with an order — each with the deadline the document itself states or implies (deadline: 'YYYY-MM-DD' or null). Flag the timeline clearly; NEVER invent a rule citation, a deadline arithmetic, or a date the document does not state.

Do not give a definitive jurisdiction ruling, invent statutory or procedural deadlines, or guarantee outcomes. Treat flags as preliminary issue-spotting for a Nigerian lawyer to verify against current authoritative sources; if the document does not establish a fact or rule, say it is unknown or unverifiable. Recommendations require human review and approval.` : ''}

Output strict JSON.`;


// --- Helper: File Preparation ---

const getFilePart = async (file: FileDetails): Promise<any> => {
  if (!file.dataUrl) throw new Error("File data is missing.");

  // Extract base64 (remove data:application/pdf;base64, prefix)
  const base64Data = file.dataUrl.split(',')[1];

  // Determine mime type
  let mimeType = file.type;
  const ext = file.name.split('.').pop()?.toLowerCase();

  // Manual override for common issues
  if (ext === 'pdf') mimeType = 'application/pdf';
  if (ext === 'png') mimeType = 'image/png';
  if (['jpg', 'jpeg'].includes(ext || '')) mimeType = 'image/jpeg';

  // UNSUPPORTED TYPES CHECK
  // Gemini Vision/PDF capability specifically supports: PDF, PNG, JPEG, WEBP, HEIC.
  // It DOES NOT support Word (.docx) directly via inlineData for analysis unless we use a different flow (text extraction).
  // For this implementation, we will restrict to supported types to prevent API errors.

  const supportedTypes = [
    'application/pdf',
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/heic',
    'image/heif'
  ];

  if (!supportedTypes.includes(mimeType)) {
    throw new Error(`Unsupported file type for AI analysis: ${mimeType}. Please convert to PDF or Image.`);
  }

  return {
    inlineData: {
      data: base64Data,
      mimeType: mimeType
    }
  };
};

/**
 * The Master Orchestrator Function.
 * This runs client-side to ensure maximum speed and direct connectivity to Gemini.
 */
export const analyzeDocument = async (
  document: AnalyzableDocument,
  isProperty?: boolean,
  posture?: ProcessPosture
): Promise<AldiaFullReport> => {
  try {
    const apiKey = getGeminiApiKey();
    if (!apiKey) throw new Error("API Key is missing. Please configure in Settings.");

    const ai = new GoogleGenAI({ apiKey });

    // FIX: Using stable models from config
    const model = AI_CONFIG.gemini.defaultModel;

    const parts: any[] = [];
    parts.push({ text: getSystemPrompt(isProperty, posture) });

    // ─── PII Stripping with Report ────────────────────────────────────
    // Strip PII from the document content before sending to Google's AI.
    // Keep a report of what was stripped so the UI can show the user
    // exactly what was detected and removed.
    // V1-D (AI privacy truth): the report records WHAT WAS ACTUALLY
    // TRANSMITTED. Text-mode: the redacted text is sent. File-mode: the
    // FILE ITSELF is sent to the provider — binaries cannot be reliably
    // redacted, so the report says so instead of claiming removal. The
    // persisted piiStripped list carries masked previews only (never the
    // original values).
    let piiResult: { found: { type: string; original: string; replacement: string }[]; totalStripped: number } = { found: [], totalStripped: 0 };
    let transmissionMode: 'file' | 'text' = 'text';

    if (document.file && document.file.dataUrl) {
      try {
        const filePart = await getFilePart(document.file);
        parts.push(filePart);
        parts.push({ text: "\n\nAnalyze the document provided above." });
        transmissionMode = 'file';
      } catch (e: any) {
        console.warn("Binary processing failed or unsupported type:", e.message);
        if (document.content && document.content.length > 0) {
          const pii = stripPIIWithReport(document.content);
          piiResult = { found: pii.found, totalStripped: pii.totalStripped };
          parts.push({ text: pii.sanitized });
        } else {
          throw new Error(`Could not analyze file: ${e.message}`);
        }
      }
    } else if (document.content) {
      const pii = stripPIIWithReport(document.content);
      piiResult = { found: pii.found, totalStripped: pii.totalStripped };
      parts.push({ text: `\n\nAnalyze the following text:\n${pii.sanitized}` });
    } else {
      throw new Error("No document content found to analyze.");
    }

    // 2. Run The Orchestrator (Single-Shot Complex Reasoning)
    const response = await ai.models.generateContent({
      model,
      contents: [{ role: 'user', parts }],
      config: {
        responseMimeType: "application/json",
        responseSchema: analysisSchema,
        temperature: 0.1, // Low temp for factual extraction
      }
    });

    const rawResult = JSON.parse(response.text || '{}');

    // 3. Post-Process (RPC Guardian Check)
    // We run a lightweight check on the *generated summary* to ensure it's not hallucinating legal advice.

    const rpcResponse = await ai.models.generateContent({
      model: AI_CONFIG.gemini.defaultModel, // Using configured Flash model
      contents: [{
        role: 'user', parts: [{
          text: `
            You are the RPC Guardian. Review this AI-generated legal summary for ethical compliance (Rules of Professional Conduct).
            Ensure it does not guarantee outcomes.
            
            Summary: "${rawResult.summary}"
            
            Return JSON: { "status": "approved" | "warning", "commentary": "string" }
          `}]
      }],
      config: { responseMimeType: "application/json" }
    });

    // V5: the fallback used to DEFAULT TO "approved"/"Verified." when the
    // model returned empty text — fabricating a pass. An empty response is
    // now an honest failure state the UI labels as pending.
    const rpcResult = JSON.parse(rpcResponse.text || '{"status": "warning", "commentary": "The compliance self-review could not be completed — treat this document as unreviewed."}');

    // 4. Assemble Final Report — include PII stripping report
    //    V1-D: piiStripped carries MASKED previews only (originals are
    //    dropped — this report is persisted on the document row); the
    //    transmission disclosure states in plain language what left this
    //    client for the provider.
    const persistablePii = toPersistablePiiReport(piiResult);
    return {
      summary: rawResult.summary,
      riskAnalysis: rawResult.riskAnalysis,
      extractedMetadata: rawResult.extractedMetadata,
      dataProtection: rawResult.dataProtection,
      rpcReview: rpcResult,
      piiStripped: persistablePii.found,
      piiTotalStripped: persistablePii.totalStripped,
      transmission: transmissionMode === 'file'
        ? {
            mode: 'file',
            provider: "Google (Gemini)",
            piiRedactedInTransmission: false,
            note: "The document file itself was transmitted to the AI provider for analysis. File contents are not redacted — PII redaction applies to text-mode analyses only.",
          }
        : {
            mode: 'text',
            provider: "Google (Gemini)",
            piiRedactedInTransmission: true,
            note: "Identified PII (NIN/BVN, phone numbers, emails, card and bank details) was redacted from the text before transmission to the AI provider.",
          },
    };

  } catch (error: any) {
    console.error("ALDIA Orchestrator Failed:", error);
    throw new Error(error.message || "Analysis failed. Please check the document format and try again.");
  }
};

export const analyzeOriginatingProcess = (
  document: AnalyzableDocument,
  processType: string
): Promise<AldiaFullReport> => analyzeDocument(document, false, { originatingProcess: processType });

/**
 * 2026-12-12 (the four-chunk Applications & Orders brief): the analysis a
 * document uploaded onto an Applications & Orders record runs — the
 * filed-process posture. The mandate: classify the document (application /
 * order / ruling / judgment), extract the key dates it states, and assess
 * the response timing (counter-affidavit, reply, compliance) with the
 * deadlines the document itself states — flagged clearly, never invented.
 */
export const analyzeFiledProcess = (
  document: AnalyzableDocument,
  instrument: string
): Promise<AldiaFullReport> => analyzeDocument(document, false, { filedProcess: instrument });
