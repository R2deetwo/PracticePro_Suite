/**
 * ALOA shared intelligence — public surface.
 *
 * Three interfaces, one engine:
 *   Ask   → normalizeInput('ask', text, { ref: messageId })
 *   Vox   → normalizeInput('vox', transcript, { ref: captureId, hint: speakerTurns })
 *   Court → normalizeInput('court', endorsement, { ref: captureId, hint: registry })
 *
 * Then `extractLegalContext(input, { complete })` for the validated context,
 * and `classifyRequest` / `routingFor` for adaptive execution.
 */

export * from './extractionSchema';
export * from './classifier';
export * from './engine';
