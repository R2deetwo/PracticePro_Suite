/**
 * aloaTrustPresentation — proportionate trust-signal presentation for
 * ARIA/ALOA (2026-12-23).
 *
 * The trust CONTRACT is unchanged (every AI output is review-required;
 * confidence is a labelled heuristic; unverified citations stay marked at
 * the citation). What this suite pins is the PROPORTION policy:
 *   - formal legal documents / court processes / interactive forms → 'full'
 *     (prominent Review Required header stays at the point of use);
 *   - ordinary conversational answers → 'compact' (one quiet metadata row —
 *     NO red banner on every reply);
 *   - error cards → 'none' (the card explains itself; never stack a generic
 *     warning above it).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    trustPresentationFor,
    isFormalLegalDocumentText,
    REVIEW_REQUIRED_TITLE,
    REVIEW_REQUIRED_HINT,
    AI_DISCLAIMER_SESSION_KEY,
} from '../../src/utils/aiTrust';

const repoRoot = join(__dirname, '..', '..');
const chatSrc = readFileSync(join(repoRoot, 'src', 'components', 'aloa', 'AloaChat.tsx'), 'utf-8');
const trustSignalsSrc = readFileSync(join(repoRoot, 'src', 'components', 'aloa', 'TrustSignals.tsx'), 'utf-8');

describe('trustPresentationFor — the decision table', () => {
    it('ordinary conversational answers → compact (no banner)', () => {
        expect(trustPresentationFor({ role: 'model', content: 'Your rent is due on the 1st. Consider sending a reminder.' })).toBe('compact');
        expect(trustPresentationFor({ role: 'model', content: 'Short answer.' })).toBe('compact');
    });

    it('error cards → none (the card explains itself; no stacked warning)', () => {
        expect(trustPresentationFor({ role: 'model', content: '**Quota Exceeded** …', isError: true })).toBe('none');
        expect(trustPresentationFor({ role: 'model', content: '**API Key Required** …', isError: true })).toBe('none');
    });

    it('interactive tool forms → full (the user is about to ACT)', () => {
        expect(trustPresentationFor({ role: 'model', content: '', interactiveForm: { fields: [] } })).toBe('full');
        expect(trustPresentationFor({ role: 'model', content: 'some text', interactiveForm: { fields: [] } })).toBe('full');
    });

    it('court processes and formal legal documents → full', () => {
        const summons = 'IN THE HIGH COURT OF LAGOS STATE\n\nHolden at Ikeja\n\nSuit No: LAG/1234/2026\n\nBETWEEN\n\nA. B. (Claimant)\nAND\nC. D. (Defendant)\n\nSTATEMENT OF CLAIM';
        expect(trustPresentationFor({ role: 'model', content: summons })).toBe('full');
        expect(trustPresentationFor({ role: 'model', content: 'Wrap-up paragraph.\n\n' + summons })).toBe('full');
    });

    it('legal instruments (deeds, tenancy agreements, notices) → full', () => {
        expect(trustPresentationFor({ role: 'model', content: 'TENANCY AGREEMENT\n\nTHIS AGREEMENT is made between the Landlord and the Tenant…' })).toBe('full');
        expect(trustPresentationFor({ role: 'model', content: 'DEED OF ASSIGNMENT\n\n…' })).toBe('full');
        expect(trustPresentationFor({ role: 'model', content: 'Legal opinion on the matter: …' })).toBe('full');
    });

    it('non-model roles and empty bubbles → none', () => {
        expect(trustPresentationFor({ role: 'user', content: 'HELLO' })).toBe('none');
        expect(trustPresentationFor(null)).toBe('none');
        expect(trustPresentationFor({ role: 'model', content: '' })).toBe('none');
        expect(trustPresentationFor({ role: 'tool', content: 'tool output' })).toBe('none');
    });
});

describe('isFormalLegalDocumentText — Nigerian legal instrument detection', () => {
    it('detects court headings and originating processes', () => {
        expect(isFormalLegalDocumentText('IN THE HIGH COURT OF LAGOS STATE\nHolden at Ikeja')).toBe(true);
        expect(isFormalLegalDocumentText('ORIGINATING SUMMONS pursuant to Order III')).toBe(true);
        expect(isFormalLegalDocumentText('MOTION ON NOTICE')).toBe(true);
        expect(isFormalLegalDocumentText('AFFIDAVIT IN SUPPORT')).toBe(true);
    });

    it('detects instruments and notices', () => {
        expect(isFormalLegalDocumentText('TENANCY AGREEMENT between the parties')).toBe(true);
        expect(isFormalLegalDocumentText('NOTICE TO QUIT')).toBe(true);
        expect(isFormalLegalDocumentText('POWER OF ATTORNEY')).toBe(true);
    });

    it('does NOT misclassify ordinary conversation', () => {
        expect(isFormalLegalDocumentText('Your arrears total ₦45,000 across three months. Shall I draft the reminder?')).toBe(false);
        expect(isFormalLegalDocumentText('I checked the matter file and the next hearing is 14 January.')).toBe(false);
        expect(isFormalLegalDocumentText('')).toBe(false);
    });
});

describe('AloaChat source contract — compact row, full header, no stacked warnings', () => {
    it('uses the presentation policy in renderAboveBubble', () => {
        expect(chatSrc).toContain('trustPresentationFor(raw)');
        expect(chatSrc).toContain("presentation === 'full'");
    });

    it('the compact row is a quiet metadata row with the full hint in the tooltip', () => {
        expect(chatSrc).toContain('AI · review required');
        expect(chatSrc).toContain('title={REVIEW_REQUIRED_HINT}');
        expect(chatSrc).toContain('aria-label={`AI-generated output — review required before relying on it. Confidence ${confidence.level} (heuristic, not a verification).`}');
    });

    it('keeps ReviewRequiredHeader for full presentation and ConfidenceChip for both', () => {
        expect(chatSrc).toContain('<ReviewRequiredHeader />');
        expect(chatSrc).toContain('<ConfidenceChip assessment={confidence} />');
    });

    it('the per-session disclaimer banner and unverified-citation legend remain wired', () => {
        expect(chatSrc).toContain('<AiDisclaimerBanner');
        expect(chatSrc).toContain('<UnverifiedCitationLegend');
    });
});

describe('TrustSignals component contract — heuristic labelling stays honest', () => {
    it('ConfidenceChip labels its BASIS honestly — heuristic vs execution-gated — never a verified probability', () => {
        // §5 reform (2026-12-27): the chip now discloses what grounded it. A
        // text-only score says (heuristic); a score capped by real retrieval
        // outcomes and tool errors says (execution-gated). It NEVER claims
        // external verification.
        expect(trustSignalsSrc).toContain('Confidence: {s.label} ({basisLabel})');
        expect(trustSignalsSrc).toContain("basis === 'execution-gated'");
        expect(trustSignalsSrc).toMatch(/It is NOT an external verification/);
        expect(trustSignalsSrc).toMatch(/A failed or empty retrieval can never produce HIGH/);
    });

    it('ReviewRequiredHeader keeps its non-dismissible aria contract', () => {
        expect(trustSignalsSrc).toContain(`aria-label={\`\${REVIEW_REQUIRED_TITLE} — \${REVIEW_REQUIRED_HINT}\`}`);
        expect(trustSignalsSrc).not.toMatch(/ReviewRequiredHeader[\s\S]{0,400}dismiss/);
    });

    it('the session-scoped disclaimer key is stable (banners never multiply per message)', () => {
        expect(AI_DISCLAIMER_SESSION_KEY).toBe('ai_disclaimer_acknowledged');
        expect(REVIEW_REQUIRED_TITLE).toBe('Review Required');
        expect(REVIEW_REQUIRED_HINT).toMatch(/Verify every fact/);
    });
});
