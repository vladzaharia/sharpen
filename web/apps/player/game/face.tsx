import type { CSSProperties, ReactNode } from "react";
import {
  Clock,
  Crest,
  type CrestTeam,
  FaceOff,
} from "../../../../packages/ui/src";
import { ICE } from "../../../../packages/ui/src/ice";
import type { Paint } from "../../../../packages/ui/src/paint";
import { media } from "../../../../packages/ui/src/tokens";
import { useTop } from "../../../shell/stage";
import { useMedia } from "../../../shell/standing";
import type { PlayerGameRow } from "../api";
import { iso } from "../next/parts";
import { isPractice, timeParts } from "../next/words";
import { opponentTeam, ownTeam } from "../shared";

/** The ice of the page: it is the same in every theme. */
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

/** The two teams' fields run up under the bar: ours at its left end, theirs at its right. Beside
 * the menu only the right end lies on the page. */
export function useTeamsTop(game: PlayerGameRow | null) {
  const beside = useMedia(media.side);
  const field = (team: CrestTeam): Paint => ({ team: side(team).team });
  const ours = game && field(ownTeam(game));
  const theirs =
    game && (isPractice(game) ? { team: NO_COLOR } : field(opponentTeam(game)));
  useTop(beside ? theirs : ours, false, theirs ?? undefined);
}

/** The two teams, with the time or the word of the game on the seam. */
export function GameFace({
  game,
  children,
  fresh,
}: {
  game: PlayerGameRow;
  children: ReactNode;
  fresh?: boolean;
}) {
  useTeamsTop(game);
  return (
    <div
      className="stride-game-before__face"
      data-alone={isPractice(game) || undefined}
    >
      <FaceOff
        fresh={fresh}
        home={side(ownTeam(game))}
        away={
          isPractice(game)
            ? {
                name: "",
                team: NO_COLOR,
                crest: <b className="stride-game-before__practice">Practice</b>,
              }
            : side(opponentTeam(game))
        }
      >
        {children}
      </FaceOff>
    </div>
  );
}

export function SeamClock({
  game,
  off,
}: {
  game: PlayerGameRow;
  /** It is not played at this time. */
  off?: boolean;
}) {
  return (
    <span
      className="stride-game-before__clock"
      data-off={off || undefined}
      data-tour="player-game-time"
    >
      <Clock
        {...timeParts(game.startsAt, game.timeZone)}
        dateTime={iso(game.startsAt)}
      />
      {off && <span className="sr-only">, not played</span>}
    </span>
  );
}
