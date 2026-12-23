import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import type { Paint } from "../../../packages/ui/src/paint";
import type { Agenda, Plan } from "../../../src/mobile/model";
import { useWorkspace } from "../../workspace";
import { gameQuery, type PlayerGameRow } from "../player/api";
import { usePlayerIdentity } from "../player/app";
import { Face, gameLine, myPaint } from "../player/next/parts";
import { scoreOf, teamPaint } from "../player/next/words";
import { PlanSign, planName } from "./trip-list";
import { type Part, startWord } from "./trip-words";

/** The game that a trip goes to, as Next has it. */
export function useTripGame(plan: Plan | undefined, agenda: Agenda) {
  const { guild } = useWorkspace();
  const gameId = agenda.entries.find((e) => e.plan.id === plan?.id)?.gameId;
  const read = useQuery({
    ...gameQuery(guild, gameId ?? ""),
    enabled: !!gameId,
  }).data;
  const row = read?.game.id === gameId ? read?.game : undefined;
  return { gameId, row, hero: row && read?.hero };
}

/** Who and when, at the top of the open block. */
export const tripLine = (plan: Plan, row?: PlayerGameRow, ended = false) =>
  row
    ? gameLine(row, ended ? <Final row={row} /> : undefined)
    : {
        sign: <PlanSign plan={plan} />,
        name: planName(plan),
        fact: (
          <Face
            at={plan.start / 1000}
            zone={plan.zone}
            word={startWord(plan)}
          />
        ),
      };

const Final = ({ row }: { row: PlayerGameRow }) => {
  const score = scoreOf(row);
  if (!score) return null;
  const { home, away } = score;
  const [ours, theirs] = row.home === false ? [away, home] : [home, away];
  return (
    <span className="device-trip__final">
      <b>
        {ours}–{theirs}
      </b>
      <small>{ours > theirs ? "Won" : ours < theirs ? "Lost" : "Tied"}</small>
    </span>
  );
};

/** The night wears my team: its dark on the road, its light at the rink. */
export function usePaints(row?: PlayerGameRow): Record<Part | "ask", Paint> {
  const me = usePlayerIdentity().data;
  return useMemo(() => {
    const team = row ? myPaint(row, me) : "steel";
    const dark: Paint =
      typeof team === "string" ? team : { ...team, deep: true };
    return {
      ask: teamPaint(row?.opponentColor),
      night: "accent",
      drive: dark,
      arrive: team,
      dressing: "accent",
      playing: "snow",
      home: dark,
    };
  }, [row, me]);
}
