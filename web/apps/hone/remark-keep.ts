import type { Remark } from "../../../src/team/coaching/practice-api";

export type Draft = { feel: Remark["feel"]; note: string };

const PREFIX = "hone-remark:";

/** Where the words about one session wait. Nothing waits for a person who is not known. */
export const remarkKey = (self: string | undefined, id: string) =>
  self && id ? `${PREFIX}${self}:${id}` : undefined;

export function keptRemark(key?: string): Draft | undefined {
  try {
    const value = key && sessionStorage.getItem(key);
    return value ? JSON.parse(value) : undefined;
  } catch {
    // A restricted browser holds the words as long as the page.
  }
}

export function keepRemark(key?: string, draft?: Draft) {
  if (!key) return;
  try {
    if (draft) sessionStorage.setItem(key, JSON.stringify(draft));
    else sessionStorage.removeItem(key);
  } catch {
    // As above.
  }
}

/** The notes are private: signing out leaves none of them in the tab. */
export function forgetRemarks(storage: Storage) {
  const keys = Array.from({ length: storage.length }, (_, at) =>
    storage.key(at),
  );
  for (const key of keys) if (key?.startsWith(PREFIX)) storage.removeItem(key);
}
