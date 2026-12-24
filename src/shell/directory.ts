import { PLACE_GROUP_NAMES } from "../copy";
import type { AppId } from "../core/app-names";
import { APP_GROUPS, type GroupId } from "./app";
import { type Level, trainingName } from "./level";

export type { GroupId } from "./app";

/** The one sign of a place. The web draws it. */
export type SignName =
  `icon:${string}` | `glyph:${string}` | `crest:${string}` | `plate:${string}`;

export type Entry = {
  id: string;
  group: GroupId;
  sign: SignName;
  name: string;
  to: string;
  /** Other pages that stand under this place, which their own path does not say. */
  also?: string[];
  /** Found by its name only: no group lists it. */
  under?: boolean;
  /** Other words people look for it by. */
  words?: string;
  fact?: { text: string; tone?: "bad" | "warn" | "good" };
  /** Only on a team with Hone+. */
  needs?: "plus";
  /** Opens this sheet where the reader stands. */
  sheet?: string;
};

/** Before the level is known, neither Hone+ nor Training is named. */
export function groupsFor(
  app: AppId,
  level: Level | undefined,
): { id: GroupId; name: string }[] {
  return APP_GROUPS[app].flatMap((id) => {
    if (id !== "training") return { id, name: PLACE_GROUP_NAMES[id] };
    return level ? { id, name: trainingName(level) } : [];
  });
}

/** The places a team at this level has. A list, a fact or a bar takes its entries from here. */
export const entriesFor = (
  entries: Entry[],
  level: Level | undefined,
): Entry[] =>
  entries.filter((entry) => entry.needs !== "plus" || level === "plus");

const LETTERS: Record<string, string> = {
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ø: "o",
  đ: "d",
  ð: "d",
  ł: "l",
  ı: "i",
  þ: "th",
  "+": " plus ",
};

/** Letters without accents or case, split into words. Apostrophes join, everything else parts. */
const wordsOf = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\p{M}'’]/gu, "")
    .toLowerCase()
    .replace(/[ßæœøđðłıþ+]/g, (letter) => LETTERS[letter] ?? letter)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** How far a typed word is from the start of another: a letter wrong, missing, extra or swapped each count one. */
function distance(typed: string, word: string) {
  let before: number[] = [];
  let row = Array.from({ length: word.length + 1 }, (_, i) => i);
  for (let i = 1; i <= typed.length; i++) {
    const next = [i];
    for (let j = 1; j <= word.length; j++) {
      const same = typed[i - 1] === word[j - 1];
      let cost = Math.min(
        (row[j - 1] ?? 0) + (same ? 0 : 1),
        (row[j] ?? 0) + 1,
        (next[j - 1] ?? 0) + 1,
      );
      if (i > 1 && typed[i - 1] === word[j - 2] && typed[i - 2] === word[j - 1])
        cost = Math.min(cost, (before[j - 2] ?? 0) + 1);
      next.push(cost);
    }
    before = row;
    row = next;
  }
  return Math.min(...row);
}

const starts = (typed: string, word: string) => word.startsWith(typed);
/** "duty" finds "duties", "skating" finds "skate". */
const stem = (word: string) =>
  word.length > 4
    ? word.replace(/(ies|y)$/, "").replace(/(ing|e)?s?$/, "")
    : word;
const related = (typed: string, word: string) => {
  const root = stem(typed);
  return starts(typed, word) || (root.length > 2 && starts(root, word));
};
/** Short words and numbers have to be right: one letter off is another word. */
const mistyped = (typed: string, word: string) => {
  const allowed =
    typed.length < 4 || /\p{N}/u.test(typed) ? 0 : typed.length < 8 ? 1 : 2;
  return (
    related(typed, word) || (allowed > 0 && distance(typed, word) <= allowed)
  );
};

/** What a search finds, best first: names before other words, and among equals the
 * `answers` (people, single settings) that no list shows. Mistakes count only when
 * nothing matches as typed. Without a query, the places as they stand. */
export function search(
  entries: Entry[],
  answers: Entry[],
  query: string,
  level: Level | undefined,
): Entry[] {
  const places = entriesFor(entries, level);
  const typed = wordsOf(query);
  if (!typed.length) return query.trim() ? [] : places;
  const whole = typed.join("");
  const known = [...entriesFor(answers, level), ...places].map((entry) => {
    const name = wordsOf(entry.name);
    const number = entry.sign.startsWith("plate:") ? entry.sign.slice(6) : "";
    return {
      entry,
      name,
      joined: name.join(""),
      other: wordsOf(
        `${number} ${entry.fact?.text ?? ""} ${entry.words ?? ""}`,
      ),
    };
  });
  for (const fits of [starts, related, mistyped]) {
    const found: { entry: Entry; rank: number }[] = [];
    for (const { entry, name, joined, other } of known) {
      const within = (words: string[]) =>
        typed.every((word) => words.some((own) => fits(word, own)));
      const rank =
        joined === whole
          ? 0
          : joined.startsWith(whole)
            ? 1
            : within(name)
              ? 2
              : typed.every((word) => other.includes(word))
                ? 3
                : within([...name, ...other])
                  ? 4
                  : undefined;
      if (rank !== undefined) found.push({ entry, rank });
    }
    if (found.length)
      return found.sort((a, b) => a.rank - b.rank).map(({ entry }) => entry);
  }
  return [];
}
