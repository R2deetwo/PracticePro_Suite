/**
 * retrievalGate — PHASE 4.3: ONE decision for whether the Rules & Forms corpus
 * tier runs this turn.
 *
 * Until this phase the corpus tier depended purely on a keyword gate (a
 * paraphrased procedural question with none of the trigger words reached the
 * model with no corpus material at all). On a thread BOUND to a matter the
 * matter itself is the legal context, so the tier runs whenever the message is
 * not trivial — the trivial check is the existing intentGate one (greetings and
 * bare acknowledgements), not a new heuristic. Unbound threads keep today's
 * keyword gate, byte for byte.
 *
 * The disclosure block and confidence caps downstream read whatever the
 * retrieval reports and are untouched by this decision.
 */

import { isSmallTalkMessage } from '../../utils/intentGate';

export interface CorpusGateInput {
  /** The thread is bound to a matter in the caller's visible set. */
  boundToMatter: boolean;
  /** The user's message text for this turn. */
  content: string;
  /** The existing keyword gate result (unchanged for unbound threads). */
  wantsLegalLookup: boolean;
}

/** True when the Rules & Forms corpus tier should run for this turn. */
export function corpusGateOpen(input: CorpusGateInput): boolean {
  if (input.boundToMatter) return !isSmallTalkMessage(input.content || '');
  return input.wantsLegalLookup;
}
