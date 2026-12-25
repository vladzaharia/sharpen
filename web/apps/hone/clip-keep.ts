const PREFIX = "hone-clip:";

/** Where an unsent message waits, by writer, player and clip. */
export const clipKey = (
  self: string | undefined,
  player: string,
  clip: string,
) => (self ? `${PREFIX}${self}:${player}:${clip}` : undefined);

export function keptClipWords(key?: string) {
  try {
    return (key && sessionStorage.getItem(key)) ?? undefined;
  } catch {
    // A restricted browser holds the words as long as the page.
  }
}

export function keepClipWords(key?: string, words?: string) {
  if (!key) return;
  try {
    if (words === undefined) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, words);
  } catch {
    // As above.
  }
}

/** The words are private: signing out leaves none of them in the tab. */
export function forgetClipWords(storage: Storage) {
  const keys = Array.from({ length: storage.length }, (_, at) =>
    storage.key(at),
  );
  for (const key of keys) if (key?.startsWith(PREFIX)) storage.removeItem(key);
}
