import { Timer } from "lucide-react";
import { type ReactNode, useContext } from "react";
import { slotTitle } from "../../../src/team/lineup-slots";
import {
  GAME_COUNTDOWN_SECONDS,
  GameHero,
  gameMatchup,
  gameStage,
  JerseyDisc,
  LineDiagram,
  rinkPositionForSlot,
  useChangeMotion,
} from "../../brand";
import { rinkPositionName } from "../../brand/rink";
import { useSessionClock } from "../../session-clock";
import { Pending } from "../../ui";
import type { Hero, PlayerGameRow } from "./api";
import { usePlayerIdentity } from "./app";
import { gamePlaceLink } from "./game-link";
import {
  countdown,
  GameClock,
  opponentTeam,
  ownTeam,
  previousTime,
  TimeChangedBadge,
} from "./shared";
import { profileTeams } from "./teams";

/** Home receives the combined place, detail receives the rink separately. */
export function rinkOf(row: PlayerGameRow, room?: string | null) {
  const place = row.place.trim();
  if (!room) return place;
  if (place === room) return "";
  const suffix = ` · ${room}`;
  return place.endsWith(suffix) ? place.slice(0, -suffix.length) : place;
}

/** A game may still read "started" while waiting for a result. Wake at
 * the scheduled end, even if the next read is still in flight. */
export function useMatchup(
  row: PlayerGameRow,
  stage?: Hero["stage"],
  { tick = 30, expiresAt }: { tick?: number; expiresAt?: number } = {},
) {
  const deadlines = expiresAt ? [row, { startsAt: expiresAt }] : [row];
  const now = Math.floor(
    useSessionClock(deadlines, row.timeZone, useContext(GameClock), tick),
  );
  const practice = row.kind === "practice";
  const game = {
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    timeZone: row.timeZone,
    now,
    ...gameMatchup({
      team: ownTeam(row),
      opponent: practice ? null : opponentTeam(row),
      status:
        row.state === "scheduled" && stage === "started"
          ? "started"
          : row.state,
      result: row.result,
      home: row.home,
    }),
  };
  return { ...game, state: gameStage({ ...game, practice }) };
}

/** The same puck drop, travel details and moved time on Home and detail. */
export function Matchup({
  row,
  home,
  headingId,
  stage,
  rink,
  lockerRoom,
  jersey,
  showEnd,
}: {
  row: PlayerGameRow;
  home?: boolean;
  headingId?: string;
  stage?: Hero["stage"];
  rink?: string;
  lockerRoom?: string | null;
  jersey?: string | null;
  showEnd?: boolean;
}) {
  const game = useMatchup(row, stage, { tick: stage === "day" ? 1 : 30 });
  const { state, now } = game;
  const venue = rink ?? row.rink ?? rinkOf(row, lockerRoom);
  // Preserve the longer game-day countdown before the last three hours.
  const early =
    stage === "day" &&
    state === "scheduled" &&
    row.startsAt - now > GAME_COUNTDOWN_SECONDS;
  return (
    <GameHero
      tour="player-game-time"
      // Its page is named by the frame.
      heading="h2"
      headingId={headingId}
      {...game}
      showEnd={showEnd}
      rink={venue}
      rinkAction={home && gamePlaceLink(row, "home", venue)}
      lockerRoom={row.room ? row.room.label : lockerRoom}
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
  reply,
  children,
}: {
  row: PlayerGameRow;
  lineup: Hero["lineup"];
  reply?: ReactNode;
  children?: ReactNode;
}) {
  const { data: me } = usePlayerIdentity();
  const team = me && profileTeams(me).find((team) => team.id === row.teamId);
  const number = team?.numeral || me?.numeral;
  const slot = lineup?.slot;
  const position = slot ? rinkPositionForSlot(slot) : null;
  const title = position ? rinkPositionName(position) : me?.name;
  const detail =
    position && slot
      ? position === "G"
        ? slot === "G1"
          ? "Starter"
          : "Backup"
        : slotTitle(slot)
      : row.spot;
  const ref = useChangeMotion<HTMLDivElement>(
    slot ?? detail ?? undefined,
    "receipt",
  );
  if (!title && !detail && !children && !reply) return null;
  return (
    <div className="player-place" data-assigned={position || undefined}>
      {title && (
        <div className="player-place__person">
          {position ? (
            <LineDiagram position={position} />
          ) : (
            number && <JerseyDisc number={number} size={40} />
          )}
          <div
            ref={position ? ref : undefined}
            aria-live="polite"
            aria-atomic="true"
          >
            <b className="display">{title}</b>
            {position && detail && <span>{detail}</span>}
          </div>
        </div>
      )}
      {reply}
      {!position && detail && (
        <div className="player-place__spot" ref={ref} aria-live="polite">
          {detail}
        </div>
      )}
      {children}
    </div>
  );
}
