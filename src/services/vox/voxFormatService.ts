/**
 * voxFormatService — the client half of the context-aware Vox engine
 * (ROUND 42). One typed wrapper around the backend `formatVoxText`
 * action; every inline Vox surface (endorsement editor, calendar/research
 * workflows, tasks, events, forms/dialogs, messages composers) formats
 * through THIS module so the intelligence stays in one place. The main
 * ALOA FAB keeps its own global flows untouched.
 */

import { ConvexHttpClient } from 'convex/browser';
import { api } from '../../../convex/_generated/api';
import { getGeminiApiKey } from '../../utils/aiUtils';
import type { VoxFormatRequest, VoxFormatOutcome } from './types';
import { bearerStorageKey } from '../../utils/authStorage';

const CONVEX_URL =
  (import.meta.env.VITE_CONVEX_URL as string) ||
  'https://gregarious-malamute-537.convex.cloud';

const convex = new ConvexHttpClient(CONVEX_URL);

function readSessionBearer(): string | undefined {
  return (
    (typeof sessionStorage !== 'undefined' &&
      sessionStorage.getItem(bearerStorageKey())) ||
    (typeof localStorage !== 'undefined' &&
      localStorage.getItem(bearerStorageKey())) ||
    undefined
  );
}

/**
 * Run the Stage-B context-aware formatting pass (Wispr-Flow style).
 * Throws on network/auth/rate-limit failures — the CALLER (useStreamingVox)
 * keeps the raw transcript and offers retry, so a failed pass never costs
 * the user their words.
 */
export async function formatVox(request: VoxFormatRequest): Promise<VoxFormatOutcome> {
  return convex.action(api.voiceCapture.formatVoxText, {
    surface: request.surface,
    mode: request.mode,
    text: request.text,
    existingText: request.existingText || undefined,
    entityContext: request.entityContext?.length ? request.entityContext : undefined,
    formFields: request.formFields?.length ? request.formFields : undefined,
    // CHUNK 1: the explicit Nigerian legal section formatter (motion prayers,
    // grounds, affidavit, pleading paragraphs…) — styles never mix.
    sectionType: request.sectionType || undefined,
    callerApiKey: getGeminiApiKey() || undefined,
    sessionToken: readSessionBearer(),
  });
}
