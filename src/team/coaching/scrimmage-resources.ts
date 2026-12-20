import { counted } from "../../copy";
import type { Learning, LearningJump, Opportunity } from "./learning-types";
import { type Scrimmage, scrimmageKey } from "./scrimmage-types";

export type ScrimmageResource = {
  card: Opportunity;
  jump: Extract<LearningJump, { kind: "replay" }>;
  shift?: number;
};

// Counts describe the whole recording, even when only the most recent
// examples fit in the training picker.
export function chapterCount(study: Scrimmage["study"]) {
  if (!study) return "";
  return [
    study.plays && counted(study.plays, "teaching play"),
    study.highlights && counted(study.highlights, "highlight"),
  ]
    .filter(Boolean)
    .join(" · ");
}

// The selected jersey is a report filter, never an identity. Only the server's
// date-specific assignment can give the viewer personal shift context.
export function scrimmageResources(
  session: Scrimmage,
  guide?: Learning,
): ScrimmageResource[] {
  const id = scrimmageKey(session.date);
  const duration = session.endsAt - session.startsAt;
  const result: ScrimmageResource[] = [];
  for (const card of guide?.cards ?? []) {
    if (
      card.role !== "skater" ||
      card.lesson.ice.net ||
      card.samples.length !== 1
    )
      continue;
    const sample = card.samples[0];
    const jump = sample?.jump;
    if (
      sample?.game !== id ||
      sample.session !== "scrimmage" ||
      sample.startsAt !== session.startsAt ||
      jump?.kind !== "replay" ||
      jump.id !== id ||
      !Number.isFinite(jump.at) ||
      !(jump.at >= 0 && jump.at < duration)
    )
      continue;
    if (card.source === "play") {
      if (
        jump.play === undefined ||
        !Number.isSafeInteger(jump.play) ||
        jump.play < 0 ||
        jump.step === undefined ||
        !Number.isSafeInteger(jump.step) ||
        jump.step < 0 ||
        jump.start === undefined ||
        !Number.isFinite(jump.start) ||
        jump.start < 0 ||
        jump.start > jump.at ||
        jump.highlight !== undefined
      )
        continue;
    } else if (
      card.source !== "highlight" ||
      !card.kind ||
      card.kind !== jump.highlight ||
      jump.play !== undefined ||
      jump.step !== undefined ||
      jump.start !== undefined
    )
      continue;
    result.push({
      card,
      jump,
      shift: session.myNumber === undefined ? undefined : sample.shift,
    });
  }
  // Preserve the training guide's priority as the initial selection.
  return result;
}
