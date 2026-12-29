/**
 * composerDraft — the Ask composer's unsent-draft persistence.
 *
 * WHY THIS MODULE EXISTS (ALOA overhaul, defect A6):
 * The composer mirrors unsent text into sessionStorage under
 * `aloa:composer-draft:<conversationKey>` so a draft survives a panel close,
 * a segment switch or a reload. The old autosave effect only *removed* that
 * mirror inside a guard that was already false on the send path (both the
 * input and the in-memory draft had just been emptied), so a submitted
 * message stayed in sessionStorage forever and was restored into the composer
 * on the next mount — the reported "my sent message came back" defect.
 *
 * The send path now clears the mirror explicitly through `clearComposerDraft`,
 * and every write carries a timestamp so stale drafts can be pruned.
 *
 * Storage format: `{ v: 1, text, at }` JSON. Legacy plain-text entries (written
 * before this module) are still read, so an upgrade never discards a draft the
 * lawyer is actively typing.
 */

export const COMPOSER_DRAFT_PREFIX = 'aloa:composer-draft:';

/** Drafts older than this are pruned on mount (mirrors the draftpro TTL). */
export const COMPOSER_DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const NEW_CHAT_DRAFT_KEY = '__new__';

export function composerDraftKey(conversationId?: string | null): string {
  return `${COMPOSER_DRAFT_PREFIX}${conversationId || NEW_CHAT_DRAFT_KEY}`;
}

/** Read a draft, tolerating the legacy plain-text format. */
export function readComposerDraft(conversationId?: string | null): string | null {
  try {
    const raw = sessionStorage.getItem(composerDraftKey(conversationId));
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.text === 'string') return parsed.text;
    } catch {
      /* legacy plain-text entry */
    }
    return raw;
  } catch {
    return null; // private mode / storage disabled
  }
}

/** Persist a draft; an empty text removes the entry. */
export function writeComposerDraft(conversationId: string | null | undefined, text: string): void {
  try {
    const key = composerDraftKey(conversationId);
    if (!text) {
      sessionStorage.removeItem(key);
      return;
    }
    sessionStorage.setItem(key, JSON.stringify({ v: 1, text, at: Date.now() }));
  } catch {
    /* private mode / quota — the in-memory draft still works this session */
  }
}

/** Remove one conversation's draft. Safe when the entry does not exist. */
export function clearComposerDraft(conversationId?: string | null): void {
  try {
    sessionStorage.removeItem(composerDraftKey(conversationId));
  } catch {
    /* private mode */
  }
}

/** Remove every composer draft (sign-out on a shared device). */
export function clearAllComposerDrafts(): number {
  let removed = 0;
  try {
    const keys = Object.keys(sessionStorage).filter((k) => k.startsWith(COMPOSER_DRAFT_PREFIX));
    for (const k of keys) {
      sessionStorage.removeItem(k);
      removed++;
    }
  } catch {
    /* private mode */
  }
  return removed;
}

/**
 * Drop expired drafts. Only versioned entries carry a timestamp; legacy
 * plain-text entries are left alone (their age is unknowable and they may be
 * an in-progress draft from before the upgrade).
 */
export function pruneComposerDrafts(now: number = Date.now(), ttlMs: number = COMPOSER_DRAFT_TTL_MS): number {
  let removed = 0;
  try {
    const keys = Object.keys(sessionStorage).filter((k) => k.startsWith(COMPOSER_DRAFT_PREFIX));
    for (const k of keys) {
      const raw = sessionStorage.getItem(k);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.at === 'number' && now - parsed.at > ttlMs) {
          sessionStorage.removeItem(k);
          removed++;
        }
      } catch {
        /* legacy entry — keep */
      }
    }
  } catch {
    /* private mode */
  }
  return removed;
}
