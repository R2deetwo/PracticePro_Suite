import { describe, it, expect } from 'vitest';
import { extractWebmInitSegment } from '../../src/utils/webmToWav';
import { ENDORSEMENT_FORMAT_SYSTEM_PROMPT } from '../../convex/voiceCapture';

describe('extractWebmInitSegment', () => {
  it('extracts the EBML header slice before the first WebM Cluster ID (0x1F43B675)', async () => {
    const header = new Uint8Array([0x1A, 0x45, 0xDF, 0xA3, 0x9F, 0x42, 0x86, 0x81, 0x01, 0x00]);
    const cluster = new Uint8Array([0x1F, 0x43, 0xB6, 0x75, 0x01, 0x02, 0x03, 0x04]);
    const combined = new Uint8Array(header.length + cluster.length);
    combined.set(header, 0);
    combined.set(cluster, header.length);

    const blob = new Blob([combined], { type: 'audio/webm' });
    const initSeg = await extractWebmInitSegment(blob);

    expect(initSeg).not.toBeNull();
    expect(initSeg!.size).toBe(header.length);
    expect(initSeg!.type).toBe('audio/webm');
    const extractedBytes = new Uint8Array(await initSeg!.arrayBuffer());
    expect(Array.from(extractedBytes)).toEqual(Array.from(header));
  });

  it('returns null for non-WebM containers without a Cluster ID', async () => {
    const mp4Bytes = new Uint8Array(32).fill(0x41);
    const blob = new Blob([mp4Bytes], { type: 'audio/mp4' });
    const initSeg = await extractWebmInitSegment(blob);
    expect(initSeg).toBeNull();
  });

  it('returns null when the blob is too small', async () => {
    const tiny = new Blob([new Uint8Array([0x1F, 0x43, 0xB6, 0x75])], { type: 'audio/webm' });
    const initSeg = await extractWebmInitSegment(tiny);
    expect(initSeg).toBeNull();
  });
});

describe('ENDORSEMENT_FORMAT_SYSTEM_PROMPT', () => {
  it('enforces the core Nigerian file endorsement structure without fabricating facts', () => {
    expect(ENDORSEMENT_FORMAT_SYSTEM_PROMPT).toContain('MATTER:');
    expect(ENDORSEMENT_FORMAT_SYSTEM_PROMPT).toContain('DATE ATTENDED:');
    expect(ENDORSEMENT_FORMAT_SYSTEM_PROMPT).toContain('WHAT TRANSPIRED:');
    expect(ENDORSEMENT_FORMAT_SYSTEM_PROMPT).toContain('NEXT ADJOURNED DATE:');
    expect(ENDORSEMENT_FORMAT_SYSTEM_PROMPT).toContain('NEVER invent facts');
  });
});
