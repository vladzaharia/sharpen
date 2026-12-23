import { typedWords } from "../../../src/team/rules/search";

/** A title in lines of about the same length, none longer than `most` where a word allows it. */
export function titleLines(title: string, most: number) {
  const words = title.split(/\s+/).filter(Boolean);
  const wrap = (limit: number) => {
    const lines: string[] = [];
    for (const word of words) {
      const last = lines.at(-1);
      if (last !== undefined && last.length + word.length + 1 <= limit)
        lines[lines.length - 1] = `${last} ${word}`;
      else lines.push(word);
    }
    return lines;
  };
  const many = wrap(most).length;
  for (let limit = Math.ceil(title.length / many); limit < most; limit++)
    if (wrap(limit).length <= many) return wrap(limit);
  return wrap(most);
}

const plain = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The text in pieces: whether a piece starts with something that was typed. */
export function markedParts(text: string, query: string) {
  const typed = typedWords(query);
  const parts: { text: string; hit: boolean }[] = [];
  for (const piece of text.split(/([\p{L}\p{N}\p{M}]+)/u)) {
    if (!piece) continue;
    const word = plain(piece);
    const hit = typed.some((one) => word.startsWith(one));
    const last = parts.at(-1);
    if (last && last.hit === hit) last.text += piece;
    else parts.push({ text: piece, hit });
  }
  return parts;
}

/** The first sentence with a typed word in it, else the first of all. */
export function sentenceOf(body: string, query: string) {
  const sentences = body.split(/(?<=[.!?])\s+/);
  return (
    sentences.find((one) => markedParts(one, query).some((part) => part.hit)) ??
    sentences[0] ??
    ""
  );
}

/** What a rule with a play is called over it: the play shows the rest. */
export const PLAY_TITLES: Record<string, string> = {
  offside: "Offside",
  "offside-puck-carrier": "With the puck",
  "delayed-offside": "Tag up",
  "offside-face-off": "After offside",
  "icing-waved-off": "No icing",
  "shorthanded-icing": "Short-handed",
  "icing-error": "Icing by mistake",
  "goalie-interference": "In the crease",
  "case-whole-puck": "All of it",
  "rink-zones": "Three zones",
  "face-off-location": "Face-off spots",
};
