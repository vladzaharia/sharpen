import { benchReads } from "../../../../src/team/coaching/reads";
import type { Finding } from "../../../../src/team/coaching/topics";
import { useCurrentFilmAccess } from "../../hone/entry";
import { HoneMark } from "../../hone/mark";
import type { DayGame } from "../jobs";
import type { Day, JobOf, Look } from "./context";
import { gameLine } from "./parts";

/** The words for the bench. Undefined while they are read, null without Hone+. */
export function useCues(
  game: DayGame,
  plus: boolean,
): Finding[] | null | undefined {
  const data = useCurrentFilmAccess(game.teamId, true, undefined, plus);
  if (!data) return data;
  const { next, evidence } = data;
  if (next?.id !== game.id) return null;
  const them =
    next.kind === "game" || next.kind === "playoff"
      ? evidence?.scouts.find(({ id }) => id === next.opponent)
      : undefined;
  return benchReads(evidence, them).map(({ finding }) => finding);
}

const mark = <HoneMark plus size={28} />;
const shutSign = <span className="rally-day__hone-shut">{mark}</span>;
const sign = <span className="rally-day__hone">{mark}</span>;
export const briefLook = (
  { game }: JobOf<"brief">,
  { home }: Pick<Day, "home">,
): Look => ({
  quiet: true,
  paint: { team: "#12e8ca" },
  shut: {
    sign: shutSign,
    name: "Bench cues",
    fact: String(game.opponent ?? ""),
  },
  opened: gameLine(game, home, { sign, name: "Bench cues" }),
});
