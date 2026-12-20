import type { Learning } from "./learning-types";
import { lessonSession } from "./lesson-session";
import type { Lesson } from "./lessons";

// This short code resolves only an exercise and its group. No individual
// observation, recording or roster ever follows a copied training link.
export function sessionCode({ ice }: Pick<Lesson, "ice">) {
  return `f${ice.i}-${ice.detail}`;
}

export function guidedSession(guide: Learning | undefined, code?: string) {
  if (!guide || !code?.startsWith("f")) return;
  const card =
    guide.cards.find((c) => sessionCode(c.lesson) === code) ??
    (guide.recap && sessionCode(guide.recap.card.lesson) === code
      ? guide.recap.card
      : undefined);
  if (card) return lessonSession(card.lesson);
}
