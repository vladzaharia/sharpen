import { useRef, useState } from "react";

/** Asks the server for the rules that answer these words: their keys, best first. */
export type AskRules = (
  words: string,
  topic: string,
) => Promise<{ keys: string[] }>;

type Asked = { id: number; words: string; topic: string } & (
  | { state: "busy" }
  | { state: "done"; keys: string[] }
  | { state: "failed"; error: unknown }
);

/**
 * The one question put to the server about these words, held by the page alone.
 * Other words or another topic drop it, so a late answer finds nothing to fill.
 * `away` is while a rule is open over the search, which keeps it.
 */
export function useAskedRules(
  ask: AskRules | undefined,
  words: string,
  topic: string,
  away: boolean,
) {
  const [asked, setAsked] = useState<Asked>();
  const last = useRef(0);
  const stale =
    !away && !!asked && (asked.words !== words || asked.topic !== topic);
  if (stale) setAsked(undefined);
  const answer = stale ? undefined : asked;
  async function run() {
    if (!ask || answer?.state === "busy" || !words.trim()) return;
    const id = ++last.current;
    const mine = { id, words, topic };
    setAsked({ ...mine, state: "busy" });
    let next: Asked;
    try {
      const { keys } = await ask(words.trim().slice(0, 100), topic);
      next = { ...mine, state: "done", keys };
    } catch (error) {
      next = { ...mine, state: "failed", error };
    }
    setAsked((now) => (now?.id === id ? next : now));
  }
  return { answer, run };
}
