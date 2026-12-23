import type { CSSProperties, ReactNode } from "react";
import { Clock, FaceOff } from "../../../../packages/ui/src";
import { ICE } from "../../../../packages/ui/src/ice";
import { Crest, type CrestTeam } from "../../../brand";
import type { Home } from "../data";
import { ownCrest, theirCrest } from "../day/parts";
import { isPractice, timeParts } from "../day/words";
import type { DayGame } from "../jobs";
import type { Stand } from "./words";

/** The ice is the same in both themes. */
export const ON_ICE = {
  "--sheet": ICE.sheet,
  "--blue": ICE.blue,
} as CSSProperties;

const NO_COLOR = "#2b323a";
const side = (team: CrestTeam) => ({
  name: team.name,
  team: /^#[\da-f]{6}$/i.test(team.colour ?? "")
    ? String(team.colour)
    : NO_COLOR,
  crest: <Crest team={team} size={160} decorative />,
});

/** The two teams, and between them the time, the score or what became of the game. */
export function Face({
  game,
  home,
  stand,
  open,
}: {
  game: DayGame;
  home: Home;
  stand: Stand;
  /** The other team's name as the way to another game. */
  open: (name: string) => ReactNode;
}) {
  return (
    <div className="rally-game__face">
      <FaceOff
        home={side(ownCrest(home))}
        away={
          isPractice(game)
            ? { name: "Practice", team: NO_COLOR, open }
            : { ...side(theirCrest(game)), open }
        }
      >
        <Seam game={game} stand={stand} />
      </FaceOff>
    </div>
  );
}

function Seam({ game, stand }: { game: DayGame; stand: Stand }): ReactNode {
  if (stand.kind === "played")
    return (
      <span
        className="rally-game__clock"
        data-word={stand.score ? undefined : ""}
      >
        <span>{stand.seam}</span>
      </span>
    );
  const off = stand.kind === "off";
  return (
    <span className="rally-game__clock" data-off={off || undefined}>
      <Clock
        {...timeParts(game.startsAt, game.timeZone)}
        dateTime={new Date(game.startsAt * 1000).toISOString()}
      />
      {off && <span className="sr-only">, not played</span>}
    </span>
  );
}
