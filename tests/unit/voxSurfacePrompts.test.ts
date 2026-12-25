/**
 * voxSurfacePrompts.test.ts — ROUND 42 backend pins (2026-12-01).
 *
 * The context-aware Vox engine: ONE action (formatVoxText), SEVEN surfaces
 * (endorsement / task / event / calendar / research / form / message).
 * This file pins the prompt contract the owner spec hinges on — the
 * Wispr-Flow core rules on every surface, the no-invention guardrails,
 * and the per-surface structure each surface owes its workflow.
 */

import { describe, it, expect } from 'vitest';
import {
  VOX_SURFACES,
  VOX_CORE_RULES,
  VOX_SURFACE_PROMPTS,
  buildVoxUserPrompt,
} from '../../convex/voiceCapture';

describe('VOX_SURFACES — the surface union', () => {
  it('lists exactly the seven owner-spec surfaces', () => {
    expect(VOX_SURFACES).toEqual([
      'endorsement',
      'task',
      'event',
      'calendar',
      'research',
      'form',
      'message',
    ]);
  });

  it('gives every surface a system prompt', () => {
    for (const surface of VOX_SURFACES) {
      expect(VOX_SURFACE_PROMPTS[surface].length).toBeGreaterThan(300);
    }
  });
});

describe('VOX_CORE_RULES — Wispr-Flow transformations on every surface', () => {
  it('strips disfluencies and resolves self-corrections', () => {
    expect(VOX_CORE_RULES).toMatch(/disfluenc/i);
    expect(VOX_CORE_RULES).toMatch(/self-correction/i);
    expect(VOX_CORE_RULES).toContain('adjourned to Monday — sorry, Thursday next week');
  });

  it('freezes facts — the no-invention guardrail', () => {
    expect(VOX_CORE_RULES).toMatch(/NEVER add anything that was not said/);
    expect(VOX_CORE_RULES).toMatch(/frozen exactly as spoken/i);
  });

  it('keeps Nigerian English spellings un-Americanised', () => {
    expect(VOX_CORE_RULES).toContain('judgement');
    expect(VOX_CORE_RULES).toMatch(/never Americanise/);
  });

  it('never rewrites an already-clean text', () => {
    expect(VOX_CORE_RULES).toMatch(/already clean, return it unchanged/);
  });
});

describe('VOX_SURFACE_PROMPTS — per-surface structure', () => {
  const endorsement = VOX_SURFACE_PROMPTS.endorsement;
  const task = VOX_SURFACE_PROMPTS.task;
  const event = VOX_SURFACE_PROMPTS.event;
  const calendar = VOX_SURFACE_PROMPTS.calendar;
  const research = VOX_SURFACE_PROMPTS.research;
  const form = VOX_SURFACE_PROMPTS.form;
  const message = VOX_SURFACE_PROMPTS.message;

  it('endorsement reuses the battle-tested endorsement sequence engine', () => {
    expect(endorsement).toMatch(/STANDARD COURTROOM ENDORSEMENT SEQUENCE/);
    expect(endorsement).toMatch(/Appearance \/ counsel/i);
    expect(endorsement).toMatch(/NEVER add anything the note does not say/);
    // The context lines are reference-only — never copied in.
    expect(endorsement).toMatch(/reference only/i);
  });

  it('task splits multiple action items and never fabricates dates', () => {
    expect(task).toMatch(/MULTIPLE tasks or action items and split them/);
    expect(task).toMatch(/"- " bullet/);
    expect(task).toMatch(/Never fabricate a deadline/);
    // assignee capture stays verbatim — no name matching
    expect(task).toMatch(/exactly as spoken/);
  });

  it('event structures labelled lines without defaulting times', () => {
    expect(event).toMatch(/Title; Date; Time; Location \/ court; Attendees; Notes/);
    expect(event).toMatch(/never default a time the speaker did not state/);
  });

  it('calendar resolves relative dates against TODAY/ACTIVE DATE and classifies categories', () => {
    expect(calendar).toMatch(/against the TODAY and ACTIVE DATE supplied in the entity context/);
    expect(calendar).toMatch(/court hearing \/ mention, meeting, deadline, reminder, or follow-up/);
    expect(calendar).toMatch(/Matter \/ property \(verbatim as referenced\)/);
    // lead-time phrases are facts — never recomputed away
    expect(calendar).toMatch(/the phrase is the fact/);
  });

  it('research distills a crisp query and preserves Nigerian legal terms verbatim', () => {
    expect(research).toMatch(/ONE crisp, high-precision search query/);
    expect(research).toMatch(/Nigerian statutory, procedural and case-law terms EXACTLY as spoken/);
    expect(research).toMatch(/Latin maxims/);
    // never invent a jurisdiction the speaker did not name
    expect(research).toMatch(/never add one they did not say/);
  });

  it('form returns strict JSON and honours the no-clobber rule', () => {
    expect(form).toMatch(/Return ONLY a JSON object mapping field keys/);
    expect(form).toMatch(/already holding a user-entered value is left alone/);
    expect(form).toMatch(/YYYY-MM-DD HH:mm/);
    expect(form).toMatch(/never invent a time/);
    expect(form).toMatch(/STRICT JSON/);
  });

  it('message drafts copy for review and never implies auto-send', () => {
    expect(message).toMatch(/ready for the user to review and send/);
    expect(message).toMatch(/never write as if the message was already sent/);
  });
});

describe('buildVoxUserPrompt — the per-surface user prompt', () => {
  const base = {
    surface: 'message',
    mode: 'dictate',
    text: 'tell Ada the hearing is on Thursday',
  };

  it('carries the entity context lines as reference-only grounding', () => {
    const prompt = buildVoxUserPrompt({
      ...base,
      entityContext: [
        { key: 'Matter title', value: 'Chinedu & Sons' },
        { key: 'Suit number', value: 'LSD/54321/2026' },
      ],
    });
    expect(prompt).toContain('ENTITY CONTEXT (reference only');
    expect(prompt).toContain('Matter title: Chinedu & Sons');
    expect(prompt).toContain('Suit number: LSD/54321/2026');
  });

  it('drops empty entity-context lines entirely', () => {
    const prompt = buildVoxUserPrompt({
      ...base,
      entityContext: [{ key: 'Matter title', value: '' }, { key: '', value: 'x' }],
    });
    expect(prompt).not.toContain('ENTITY CONTEXT');
  });

  it('labels the three modes distinctly', () => {
    const dictate = buildVoxUserPrompt({ ...base, mode: 'dictate' });
    const append = buildVoxUserPrompt({ ...base, mode: 'append' });
    const reformat = buildVoxUserPrompt({ ...base, mode: 'reformat' });
    expect(dictate).toContain('MODE: DICTATE');
    expect(append).toContain('MODE: APPEND');
    expect(append).toContain('the existing draft is supplied for context only');
    expect(reformat).toContain('MODE: REFORMAT');
    expect(reformat).toContain('without adding anything');
  });

  it('supplies the existing text as context for append passes', () => {
    const prompt = buildVoxUserPrompt({
      ...base,
      mode: 'append',
      existingText: 'Case: Chinedu & Sons — hearing Thursday',
    });
    expect(prompt).toContain('EXISTING TEXT (context only — do NOT rewrite it)');
    expect(prompt).toContain('Case: Chinedu & Sons — hearing Thursday');
  });

  it('renders the form FIELD LIST with ALREADY FILLED vs EMPTY', () => {
    const prompt = buildVoxUserPrompt({
      surface: 'form',
      mode: 'dictate',
      text: 'file the reply before Friday assign to Ada',
      formFields: [
        { key: 'title', label: 'Task title', type: 'text', currentValue: '' },
        { key: 'dueDate', label: 'Due date', type: 'date', currentValue: '2026-12-04' },
        { key: 'assignee', label: 'Assignee', type: 'text' },
      ],
    });
    expect(prompt).toContain('FIELD LIST (return JSON values ONLY for fields the dictation supplies)');
    expect(prompt).toContain('- title (label: Task title, type: text) = EMPTY');
    expect(prompt).toContain('- dueDate (label: Due date, type: date) = ALREADY FILLED: "2026-12-04"');
    expect(prompt).toContain('- assignee (label: Assignee, type: text) = EMPTY');
  });

  it('wraps the text to format in the exact delimiters', () => {
    const prompt = buildVoxUserPrompt({ ...base });
    expect(prompt).toContain('TEXT TO FORMAT (format THIS only):\n"""tell Ada the hearing is on Thursday"""');
  });
});
