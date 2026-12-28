import { sweaterName } from "../../../../packages/ui/src/sweater-name";
import { OPPONENT_FALLBACK } from "../../../../src/copy";
import type { skatersIn, Trouble } from "../jobs";

export { dayWord } from "../../../../src/core/game-clock";
export {
  apart,
  dayInWords,
  leftWords,
  teamPaint,
  timeParts,
} from "../../player/next/words";

type Against = { kind: string; opponent?: unknown };
export const isPractice = ({ kind }: Against) => kind === "practice";
export const against = ({ opponent }: Against) =>
  String(opponent ?? "").trim() || OPPONENT_FALLBACK;
export const titleOf = (game: Against) =>
  isPractice(game) ? "Practice" : `vs ${against(game)}`;

const LIST = new Intl.ListFormat("en-US");
export const namesWords = (names: string[]) => LIST.format(names);
/** "Moe and Dee out", or how many who are in against how many it takes. */
export const outWords = (out: string[]) =>
  out.length ? `${LIST.format(out)} out` : null;
export const shortWords = ({ short }: Trouble) =>
  short && `${short.count} in, ${short.minimum} to start`;

export const skaterWords = (
  skaters: NonNullable<ReturnType<typeof skatersIn>>,
) => `${skaters.forwards} F and ${skaters.defenders} D in`;

export { sweaterName as lastName };
export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? "";
/** The letter on the sweater of a Captain and an Alternate. */
export const markLetter = (mark?: "captain" | "alternate" | null) =>
  mark === "captain" ? "C" : mark === "alternate" ? "A" : undefined;
