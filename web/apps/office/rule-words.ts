import type { RuleView } from "../../../src/team/rules/store";
import { onNewPerson } from "../../shell/memory";

export type RuleWords = {
  title: string;
  body: string;
  citation: string;
  page: string;
  decides: boolean;
};

export const RULE_LIMITS = { title: 60, body: 300, citation: 80 } as const;

export const wordsOf = (rule: RuleView): RuleWords => ({
  title: rule.title,
  body: rule.body,
  citation: rule.citation,
  page: String(rule.page),
  decides: rule.league_decides === 1,
});

export const sameWords = (a: RuleWords, b: RuleWords) =>
  a.title.trim() === b.title.trim() &&
  a.body.trim() === b.body.trim() &&
  a.citation.trim() === b.citation.trim() &&
  a.page.trim() === b.page.trim() &&
  a.decides === b.decides;

type Faults = Partial<Record<"title" | "body" | "citation" | "page", string>>;

/** What keeps a rule from being saved, by field, in the order of the form. */
export function ruleFaults(words: RuleWords): Faults {
  const faults: Faults = {};
  for (const [field, name] of [
    ["title", "Title"],
    ["body", "Text"],
    ["citation", "Citation"],
  ] as const) {
    const length = words[field].trim().length;
    if (!length || length > RULE_LIMITS[field])
      faults[field] = `${name} is 1 to ${RULE_LIMITS[field]} characters`;
  }
  if (!/^[1-9]\d*$/.test(words.page.trim())) faults.page = "From 1 up";
  return faults;
}

/** What was typed and not saved, by version and rule. It outlives the pane and the page. */
export type Kept = { words: RuleWords; version: number; mine?: RuleWords };
export const kept = new Map<string, Kept>();
onNewPerson(() => kept.clear());
export const slotOf = (rule: Pick<RuleView, "rule_set_id" | "key">) =>
  `${rule.rule_set_id}:${rule.key}`;

/** The first rule of a draft whose typed words are not in it yet. */
export const unsavedRule = (rules: readonly RuleView[], set: string) =>
  rules.find((rule) => rule.rule_set_id === set && kept.has(slotOf(rule)));

type Versioned = {
  id: string;
  state: string;
  provider: string | null;
  league_ref: string | null;
};

/** The published version of the same league that a draft would replace. The
 * sets come newest first. */
export const replacedBy = <T extends Versioned>(
  draft: Versioned,
  sets: readonly T[],
) =>
  sets.find(
    (one) =>
      one.state === "published" &&
      one.provider === draft.provider &&
      one.league_ref === draft.league_ref,
  );

/** The rules of a draft that read differently from the version in use. */
export function changedRules(
  draft: readonly RuleView[],
  inUse: readonly RuleView[],
) {
  const before = new Map(inUse.map((rule) => [rule.key, rule]));
  return draft.flatMap((rule) => {
    const was = before.get(rule.key);
    return was && sameWords(wordsOf(was), wordsOf(rule)) ? [] : [{ rule, was }];
  });
}

const sentences = (text: string) =>
  text.match(/[^.?!]+[.?!]*/g)?.flatMap((part) => part.trim() || []) ?? [];

/** The first sentence that went and the first that came. */
export function firstChange(was: string, now: string) {
  const old = sentences(was);
  const next = sentences(now);
  return {
    gone: old.find((sentence) => !next.includes(sentence)),
    come: next.find((sentence) => !old.includes(sentence)),
  };
}

/** Text cut where a typed word starts a word, so that it can be marked. */
export function markedParts(text: string, typed: readonly string[]) {
  if (!typed.length) return [{ text, hit: false }];
  const start = new RegExp(
    `(?<![\\p{L}\\p{N}])((?:${typed.join("|")})[\\p{L}\\p{N}]*)`,
    "giu",
  );
  return text
    .split(start)
    .map((part, index) => ({ text: part, hit: index % 2 === 1 }))
    .filter((part) => part.text);
}

/** A long rule starts at the sentence that holds a typed word. */
export function fromTheHit(text: string, typed: readonly string[]) {
  const all = sentences(text);
  const at = all.findIndex((sentence) =>
    markedParts(sentence, typed).some((part) => part.hit),
  );
  return at > 0 ? all.slice(at).join(" ") : text;
}
