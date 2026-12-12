import { useQuery } from "@tanstack/react-query";
import { Timer } from "lucide-react";
import { type ReactNode, useContext } from "react";
import {
  GameHero,
  gameTime,
  JerseyDisc,
  LineDiagram,
  type RinkPosition,
  rinkPositionForSlot,
  useChangeMotion,
} from "../../brand";
import { useWorkspace } from "../../workspace";
import { type Hero, meQuery, type PlayerGameRow } from "./api";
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
  stage,
  rink,
  lockerRoom,
  jersey,
}: {
  row: PlayerGameRow;
  stage?: Hero["stage"];
  rink?: string;
  lockerRoom?: string | null;
  jersey?: string | null;
}) {
  const serverNow = useContext(GameClock);
  const now = useNow(serverNow, stage === "day" ? 1000 : 30_000);
  const state =
    row.state === "scheduled" && stage === "started" ? "started" : row.state;
  const timing = { startsAt: row.startsAt, now, timeZone: row.timeZone, state };
  // Keep the game-day countdown before the three-hour dial window.
  const early =
    stage === "day" && state === "scheduled" && !gameTime(timing).detail;
  return (
    <GameHero
      {...timing}
      left={ownTeam(row)}
      right={opponentTeam(row)}
      score={
        row.result && {
          left: row.result.goalsFor,
          right: row.result.goalsAgainst,
        }
      }
      rink={rink ?? rinkOf(row, lockerRoom)}
      lockerRoom={lockerRoom}
      jersey={jersey}
      under={
        state === "scheduled" && row.previousStartsAt ? (
          <span className="player-moved">
            <TimeChangedBadge /> <s>was {previousTime(row)}</s>
          </span>
        ) : early && row.startsAt > now ? (
          <span className="player-until">
            <Timer aria-hidden /> Puck drop in {countdown(row.startsAt - now)}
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
  const { guild } = useWorkspace();
  const { data: me } = useQuery({ ...meQuery(guild), retry: false });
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
