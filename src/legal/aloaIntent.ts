/**
 * src/legal/aloaIntent.ts — Intent Differentiation & Conversational
 * Progression Classifier for ALOA™ (Part VI).
 *
 * Distinguishes information/procedural questions ("What documents are normally
 * required...?") from explicit drafting instructions ("Prepare the application
 * and supporting affidavit...") so ALOA never hijacks an informational
 * question into premature drafting while proceeding decisively on explicit
 * drafting instructions.
 *
 * Pure TypeScript — zero React/Convex/LLM imports.
 */

export type AloaUserIntent =
  | 'information_request'
  | 'legal_research'
  | 'procedural_explanation'
  | 'strategic_advice'
  | 'drafting_recommendation'
  | 'explicit_drafting'
  | 'document_review'
  | 'document_revision'
  | 'multi_document_packet'
  | 'followup_continuation'
  | 'interrupted_recovery';

export interface IntentClassification {
  intent: AloaUserIntent;
  shouldAutoDraft: boolean;
  shouldOfferSuggestionCard: boolean;
  isShortConfirmation: boolean;
  reasoning: string;
}

const SHORT_CONFIRMATION_RE = /^(?:yes|yeah|yep|please\s+do|go\s+ahead|proceed|ok(?:ay)?|sure|do\s+it|draft\s+it|start)[\s.!]*$/i;
const REVISION_RE = /\b(make\s+the\s+\w+\s+more\s+detailed|revise|amend|edit\s+the\s+draft|update\s+the\s+(?:affidavit|claim|letter|address)|tighten)\b/i;
const PACKET_RE = /\b(all\s+the\s+documents|full\s+packet|bundle\s+of\s+documents|application\s+and\s+(?:supporting\s+)?affidavit|prepare\s+the\s+documents\s+for)\b/i;
const EXPLICIT_DRAFT_RE = /\b(draft|prepare|write|generate|draw\s+up)\s+(?:a|an|the|this|my)?\s*(?:demand\s+letter|writ|statement\s+of\s+claim|statement\s+of\s+defence|affidavit|motion|written\s+address|quit\s+notice|agreement|contract|letter|application|petition|originating\s+summons)\b/i;
const INFO_QUESTION_RE = /^(?:what|which|how|when|why|can\s+you\s+explain|tell\s+me\s+about|what\s+documents\s+are\s+(?:normally\s+)?required)\b/i;
const STRATEGY_RE = /\b(strategy|what\s+should\s+(?:i|we)\s+do|options|advise|best\s+approach|how\s+do\s+we\s+handle|risks)\b/i;
const REVIEW_RE = /\b(review\s+this|check\s+this\s+(?:agreement|contract|draft|document)|analyse\s+this)\b/i;
const RESEARCH_RE = /\b(research|authorities|case\s+law|statutory\s+provision|what\s+does\s+the\s+law\s+say)\b/i;

export function classifyAloaIntent(
  messageText: string,
  opts?: { hasPendingSuggestion?: boolean; hasInterruptedOperation?: boolean },
): IntentClassification {
  const text = (messageText || '').trim();
  if (!text) {
    return {
      intent: 'information_request',
      shouldAutoDraft: false,
      shouldOfferSuggestionCard: false,
      isShortConfirmation: false,
      reasoning: 'Empty prompt.',
    };
  }

  if (opts?.hasInterruptedOperation && /\b(status|check|recover|reopen|where\s+is\s+my\s+draft)\b/i.test(text)) {
    return {
      intent: 'interrupted_recovery',
      shouldAutoDraft: false,
      shouldOfferSuggestionCard: false,
      isShortConfirmation: false,
      reasoning: 'User is checking or recovering an interrupted operation.',
    };
  }

  if (SHORT_CONFIRMATION_RE.test(text) && opts?.hasPendingSuggestion) {
    return {
      intent: 'followup_continuation',
      shouldAutoDraft: true,
      shouldOfferSuggestionCard: false,
      isShortConfirmation: true,
      reasoning: 'Short affirmative confirmation following a pending drafting/action suggestion.',
    };
  }

  if (REVISION_RE.test(text)) {
    return {
      intent: 'document_revision',
      shouldAutoDraft: false,
      shouldOfferSuggestionCard: true,
      isShortConfirmation: false,
      reasoning: 'User is requesting revision of an existing draft.',
    };
  }

  if (INFO_QUESTION_RE.test(text) && !EXPLICIT_DRAFT_RE.test(text)) {
    return {
      intent: /\b(document|required|procedure|process|order|rule)\b/i.test(text)
        ? 'procedural_explanation'
        : 'information_request',
      shouldAutoDraft: false,
      shouldOfferSuggestionCard: true,
      isShortConfirmation: false,
      reasoning: 'Informational or procedural question — explain first and offer next-step suggestion without auto-drafting.',
    };
  }

  if (PACKET_RE.test(text) && /\b(prepare|draft|generate)\b/i.test(text)) {
    return {
      intent: 'multi_document_packet',
      shouldAutoDraft: true,
      shouldOfferSuggestionCard: true,
      isShortConfirmation: false,
      reasoning: 'Explicit multi-document packet instruction.',
    };
  }

  if (EXPLICIT_DRAFT_RE.test(text)) {
    return {
      intent: 'explicit_drafting',
      shouldAutoDraft: true,
      shouldOfferSuggestionCard: false,
      isShortConfirmation: false,
      reasoning: 'Explicit single-document drafting instruction.',
    };
  }

  if (REVIEW_RE.test(text)) {
    return {
      intent: 'document_review',
      shouldAutoDraft: false,
      shouldOfferSuggestionCard: true,
      isShortConfirmation: false,
      reasoning: 'Document/contract review request.',
    };
  }

  if (STRATEGY_RE.test(text)) {
    return {
      intent: 'strategic_advice',
      shouldAutoDraft: false,
      shouldOfferSuggestionCard: true,
      isShortConfirmation: false,
      reasoning: 'Strategic advice request — evaluate options and recommend next step.',
    };
  }

  if (RESEARCH_RE.test(text)) {
    return {
      intent: 'legal_research',
      shouldAutoDraft: false,
      shouldOfferSuggestionCard: true,
      isShortConfirmation: false,
      reasoning: 'Legal research request.',
    };
  }

  return {
    intent: 'information_request',
    shouldAutoDraft: false,
    shouldOfferSuggestionCard: false,
    isShortConfirmation: false,
    reasoning: 'General legal/practice inquiry.',
  };
}
