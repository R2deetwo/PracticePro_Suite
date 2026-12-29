/**
 * aloaDataPathIntegrity — pins the ALOA overhaul's data-loss fixes.
 *
 * The audit traced the reported Vox failure to an ordering defect: the server
 * transcribed a segment BEFORE recording it on the capture row, so any
 * provider failure left zero segment texts and finalize reported
 * "No audio segments were uploaded for this capture." while the audio sat
 * archived. The client then swept dead-lettered audio as queue tidy-up.
 *
 * These tests are source contracts (the repo's established pattern for
 * cross-file invariants): they fail if the ordering regresses, if a provider
 * fetch loses its deadline, or if the submitted-message draft mirror stops
 * being cleared on send.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

const voiceCapture = read('convex/voiceCapture.ts');
const voiceInternal = read('convex/voiceCaptureInternal.ts');
const audioQueue = read('src/services/voice/audioQueue.ts');
const aloaChat = read('src/components/aloa/AloaChat.tsx');
const authContext = read('src/contexts/AuthContext.tsx');
const aloaProvider = read('src/contexts/AloaProvider.tsx');

/** The source of one exported Convex action, sliced from its declaration. */
function sliceFrom(source: string, startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker);
  expect(start, `missing ${startMarker}`).toBeGreaterThan(-1);
  const end = source.indexOf(endMarker, start);
  expect(end, `missing ${endMarker}`).toBeGreaterThan(start);
  return source.slice(start, end);
}

describe('Vox upload — the segment is recorded BEFORE the provider call', () => {
  const upload = sliceFrom(voiceCapture, 'export const uploadSegment = action({', 'export const finalizeCapture');

  it('appends a pending segment row before calling the transcriber', () => {
    const pendingAppend = upload.indexOf('provider: "pending"');
    const transcribe = upload.indexOf('await transcribeSegment(ctx');
    expect(pendingAppend).toBeGreaterThan(-1);
    expect(transcribe).toBeGreaterThan(pendingAppend);
  });

  it('marks a failed transcription instead of dropping the segment', () => {
    expect(upload).toMatch(/provider:\s*`failed:/);
    // The failure path must still rethrow so the client can retry.
    expect(upload).toMatch(/clearTurns:\s*true[\s\S]{0,200}throw err;/);
  });

  it('reuses archived audio on retry instead of storing a duplicate blob', () => {
    expect(upload).toMatch(/archived\s*\?\s*String\(archived\)/);
  });

  it('does not re-transcribe a frame the silence gate already classified', () => {
    expect(upload).toContain('existingText?.provider === "skipped-silence"');
  });
});

describe('Vox finalize — archived audio is retried, never misreported', () => {
  const finalize = sliceFrom(voiceCapture, 'export const finalizeCapture = action({', '\nexport const ');

  it('only reports a missing upload when nothing reached storage', () => {
    const noSegments = finalize.indexOf('if (archived.length === 0)');
    const missingUpload = finalize.indexOf('No audio segments were uploaded for this capture.');
    expect(noSegments).toBeGreaterThan(-1);
    expect(missingUpload).toBeGreaterThan(noSegments);
  });

  it('retries stored audio before failing', () => {
    const retry = finalize.indexOf('await retryArchivedSegments(ctx');
    const preserved = finalize.indexOf('Your recording is preserved');
    expect(retry).toBeGreaterThan(-1);
    expect(preserved).toBeGreaterThan(retry);
  });

  it('never deletes audio on a transcription failure', () => {
    const retryBlock = finalize.slice(
      finalize.indexOf('await retryArchivedSegments(ctx'),
      finalize.indexOf('const verbatim = assembleVerbatim')
    );
    expect(retryBlock).not.toContain('storage.delete');
  });
});

describe('Vox provider calls are bounded', () => {
  it('uses fetchWithTimeout for every provider request in voiceCapture', () => {
    // Exactly one raw fetch remains — inside fetchWithTimeout itself.
    expect((voiceCapture.match(/await fetch\(/g) ?? []).length).toBe(1);
    const uses = voiceCapture.match(/fetchWithTimeout\(/g) ?? [];
    expect(uses.length).toBeGreaterThanOrEqual(4);
  });

  it('defines a finite provider deadline', () => {
    const m = voiceCapture.match(/PROVIDER_TIMEOUT_MS = ([0-9_]+)/);
    expect(m).not.toBeNull();
    const value = Number((m![1] as string).replace(/_/g, ''));
    expect(value).toBeGreaterThan(0);
    expect(value).toBeLessThanOrEqual(120_000);
  });
});

describe('Vox internal hands', () => {
  it('exports setSegmentText for in-place transcription updates', () => {
    expect(voiceInternal).toContain('export const setSegmentText = internalMutation({');
    expect(voiceInternal).toMatch(/if \(row\.firmId !== args\.firmId\) throw new Error\("Not authorized\."\)/);
  });
});

describe('Client queue — un-uploaded audio is never swept', () => {
  it('only deletes a dead segment the server actually acknowledged', () => {
    expect(audioQueue).toContain('s.status === "dead" && s.uploaded === true');
  });

  it('keeps the capture row when dead segments still hold the only audio copy', () => {
    expect(audioQueue).toContain('s.status === "dead" && s.uploaded !== true');
    expect(audioQueue).toContain('hasUnuploadedAudio');
  });
});

describe('Composer — a submitted message cannot return as a draft', () => {
  it('clears the sessionStorage mirror on the main send path', () => {
    const send = sliceFrom(aloaChat, 'const handleSend = async', '\n    const toggleErrorDetails');
    const clears = send.match(/clearComposerDraft\(activeConversationId\)/g) ?? [];
    expect(clears.length).toBeGreaterThanOrEqual(4); // guard, preflight, demo, main
  });

  it('removes the mirror when the composer empties (the old guard bug)', () => {
    expect(aloaChat).toMatch(/else \{[\s\S]{0,900}clearComposerDraft\(activeConversationId\)/);
  });

  it('clears the new-chat draft when the first message promotes the conversation id', () => {
    expect(aloaChat).toContain(`prevConvKeyRef.current === '__new__' && key !== '__new__'`);
  });

  it('prunes expired drafts on mount and restores through the shared reader', () => {
    expect(aloaChat).toContain('pruneComposerDrafts()');
    expect(aloaChat).toContain('readComposerDraft(activeConversationId)');
  });

  it('purges composer drafts on sign-out (shared-device handover)', () => {
    expect(authContext).toContain("k.startsWith('aloa:composer-draft:')");
  });

  it('clears the new-chat draft on resetChat', () => {
    expect(aloaProvider).toContain("sessionStorage.removeItem('aloa:composer-draft:__new__')");
  });

  it('uses the classified tier for model routing instead of the old regex', () => {
    expect(aloaChat).toContain('classifyRequest(content');
    expect(aloaChat).toContain('turnRouting.model');
    expect(aloaChat).not.toContain('AUTO_ANALYTICAL_RE');
  });

  it('names real progress stages instead of a flat "Writing…"', () => {
    expect(aloaChat).not.toMatch(/setAloaStatus\('Writing…'\)/);
    expect(aloaChat).toContain("setAloaStatus('Preparing your response…')");
  });

  it('uses the computed help text on the error card (cancellation copy)', () => {
    expect(aloaChat).toContain('content: `**${errorMessage}**\\n\\n${helpText}${stageLine}`');
  });
});
