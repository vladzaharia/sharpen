import { TrafficCone } from "lucide-react";
import { Crest, type CrestTeam } from "../../../../packages/ui/src";
import { AWAY } from "../../../../src/copy";
import { clock, dayLabel } from "../../../../src/core/game-clock";
import { Styles } from "../../../shell/styles";
import css from "./game-name.css?url";

/**
 * One game where no table stands: day, time, crest, opponent and a small line under it,
 * in the order of the Games rows. Away is said in words; home is what goes unsaid.
 */
export function GameName({
  at,
  timeZone,
  opponent,
  practice,
  away,
}: {
  at: number;
  timeZone: string;
  opponent: CrestTeam;
  practice?: boolean;
  away?: boolean;
}) {
  return (
    <span className="office-game-name">
      <Styles href={css} />
      <span className="office-game-name__at">
        <b>{dayLabel(at, Date.now() / 1000, timeZone)}</b>
        <span>{clock(at, timeZone)}</span>
      </span>
      {practice ? (
        <TrafficCone aria-hidden className="office-game-name__cone" />
      ) : (
        <Crest team={opponent} size={32} decorative />
      )}
      <span>
        <b>{practice ? "Practice" : opponent.name}</b>
        {away && !practice && <small>{AWAY}</small>}
      </span>
    </span>
  );
}
