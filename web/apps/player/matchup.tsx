import { Timer } from "lucide-react";
import { type ReactNode, useContext } from "react";
import {
  GAME_COUNTDOWN_SECONDS,
  GameHero,
  gameMatchup,
  JerseyDisc,
  LineDiagram,
  type RinkPosition,
  rinkPositionForSlot,
  useChangeMotion,
} from "../../brand";
import { Pending } from "../../ui";
import type { Hero, PlayerGameRow } from "./api";
import { usePlayerIdentity } from "./app";
import {
  countdown,
  GameClock,
  opponentTeam,
  ownTeam,
  previousTime,
  profileTeams,
  TimeChangedBadge,
  useNow,
} from "./shared";

/** Home receives the combined place, detail receives the rink separately. */
function rinkOf(row: PlayerGameRow, room?: string | null) {
  const place = row.place.trim();
  if (!room) return place;
  if (place === room) return "";
  const suffix = ` · ${room}`;
  return place.endsWith(suffix) ? place.slice(0, -suffix.length) : place;
}

/** The same puck drop, travel details and moved time on Home and detail. */
export function Matchup({
  row,
  headingId,
  stage,
  rink,
  lockerRoom,
  jersey,
  showEnd,
}: {
  row: PlayerGameRow;
  headingId?: string;
  stage?: Hero["stage"];
  rink?: string;
  lockerRoom?: string | null;
  jersey?: string | null;
  showEnd?: boolean;
}) {
  const sample = useContext(GameClock);
  const now = useNow(sample, stage === "day" ? 1000 : 30_000);
  const state =
    row.state === "scheduled" && stage === "started" ? "started" : row.state;
  const timing = {
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    now,
    timeZone: row.timeZone,
  };
  // Preserve the longer game-day countdown before the last three hours.
  const early =
    stage === "day" &&
    state === "scheduled" &&
    row.startsAt - now > GAME_COUNTDOWN_SECONDS;
  return (
    <GameHero
      headingId={headingId}
      {...timing}
      {...gameMatchup({
        team: ownTeam(row),
        opponent: row.kind === "practice" ? null : opponentTeam(row),
        status: state,
        result: row.result,
        home: row.home,
      })}
      showEnd={showEnd}
      rink={rink ?? rinkOf(row, lockerRoom)}
      lockerRoom={lockerRoom}
      jersey={jersey}
      under={
        state === "scheduled" && row.previousStartsAt ? (
          <span className="player-moved">
            <TimeChangedBadge /> <s>was {previousTime(row)}</s>
          </span>
        ) : early ? (
          <span className="player-until">
            <Timer aria-hidden />{" "}
            {row.kind === "practice" ? "Practice" : "Puck drop"} in{" "}
            {countdown(row.startsAt - now)}
          </span>
        ) : null
      }
    />
  );
}

const positionName: Record<RinkPosition, string> = {
  C: "Center",
  LW: "Left wing",
  RW: "Right wing",
  LD: "Left defense",
  RD: "Right defense",
  G: "Goalie",
};

/** Show the matchup straight away. When this game has a personal spot,
 * resolve the name and number before putting controls underneath them.
 * A refresh or a failed identity read never hides the actions. */
export function MatchContent({
  personal,
  className = "",
  children,
}: {
  personal: boolean;
  className?: string;
  children: ReactNode;
}) {
  const me = usePlayerIdentity();
  return (
    <div className={`app-content ${className}`}>
      {personal && me.isLoading ? <Pending page /> : children}
    </div>
  );
}

/** Never turn a position preference, draft or other team's number into a placement. */
export function PlayerPlace({
  row,
  lineup,
  children,
}: {
  row: PlayerGameRow;
  lineup: Hero["lineup"];
  children?: ReactNode;
}) {
  const { data: me } = usePlayerIdentity();
  const team = me && profileTeams(me).find((team) => team.id === row.teamId);
  const number = team?.numeral || me?.numeral;
  const position = lineup?.slot ? rinkPositionForSlot(lineup.slot) : null;
  const place =
    position && position !== "G" && lineup
      ? `${position.endsWith("D") ? "D pair" : "Line"} ${lineup.label.slice(1)} · ${positionName[position]}`
      : row.spot || (position ? positionName[position] : null);
  const ref = useChangeMotion<HTMLSpanElement>(place ?? undefined, "receipt");
  if (!me?.name && !place && !children) return null;
  return (
    <div className="player-place">
      <div className="player-place__person">
        {number && <JerseyDisc number={number} size={44} />}
        <div>
          {me?.name && <b className="display">{me.name}</b>}
          {place && <span ref={ref}>{place}</span>}
        </div>
        <LineDiagram position={position} />
      </div>
      {children}
    </div>
  );
}
