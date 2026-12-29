import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { ArrowUpRight, Film, Play, Upload } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import {
  GAME_PREP,
  MANAGE_FILM,
  PLAYER_REVIEWS,
  SCOUTING,
  UPLOAD_GOALIE_CLIP,
} from "../../../src/copy";
import type { PlayerGameRow } from "../../../src/player/views";
import { positionView } from "../../../src/team/coaching/practice-reads";
import {
  briefing,
  count,
  forGame,
  roleOf,
  unitOf,
} from "../../../src/team/coaching/reads";
import { keyOf } from "../../../src/team/coaching/report-key";
import { sampleTime } from "../../../src/team/coaching/time";
import { topics } from "../../../src/team/coaching/topics";
import { playerPaths } from "../../routes";
import { plural } from "../../team/format";
import { scopedSearch, useWorkspace } from "../../workspace";
import { usePlayerIdentity } from "../player/app";
import { gameReviewPosition, rallyReview, sampleScope } from "./card";
import { clock, honeQuery, iceTime, type Screen, type Visit } from "./data";
import { gameFocus } from "./learning";
import { HoneMark } from "./mark";
import { startOnArrival } from "./navigation";
import { readOptions } from "./runner-options";
import { wakeWhistle } from "./runner-whistle";

export function HoneLink({
  staff = false,
  team,
  section,
  detail,
  role,
  replay,
  game,
  player,
  run,
  children,
  className = "button button--quiet",
}: {
  staff?: boolean;
  team: string;
  section: Screen;
  detail?: string;
  role?: Visit["role"];
  replay?: string;
  game?: string;
  player?: string;
  /** Starts this drill's clock at once. */
  run?: number;
  children: ReactNode;
  className?: string;
}) {
  const { guild } = useWorkspace();
  const current = useSearch({ strict: false });
  // Only an in-app visit can return to its event. Opening a pasted URL
  // starts with a fresh history entry and keeps Back inside Hone.
  const fromEvent =
    current.replyGame ||
    current.iceTime ||
    (game && (section === "video" || section === "camera"));
  // Back from a drill started here leads here.
  const state =
    fromEvent || run !== undefined ? { honeStep: { up: 1 } } : undefined;
  const onClick =
    run === undefined
      ? undefined
      : (event: MouseEvent) => {
          // A new tab gets the drill's page and no running clock.
          if (event.metaKey || event.ctrlKey || event.shiftKey) return;
          if (readOptions().whistle) void wakeWhistle();
          startOnArrival(run);
        };
  const search = scopedSearch(current, guild, {
    team,
    section: String(section),
    detail,
    role,
    replay,
    game,
    // An address says a player by a key, never by the id.
    player: player && keyOf(player),
  });
  return staff ? (
    <Link
      className={className}
      to="/apps/gameday/team/$view"
      params={{ view: "hone" }}
      search={search}
      state={state}
      onClick={onClick}
    >
      {children}
    </Link>
  ) : (
    <Link
      className={className}
      to={playerPaths.hone}
      search={search}
      state={state}
      onClick={onClick}
    >
      {children}
    </Link>
  );
}

export function PlayerCoach({
  row,
  ended,
}: {
  row: PlayerGameRow;
  ended?: boolean;
}) {
  const me = usePlayerIdentity();
  const enabled =
    me.data?.teams.find((t) => t.id === row.teamId)?.hone === "plus";
  if (row.guest || !enabled) return null;
  return (
    <HoneFooter
      team={row.teamId}
      game={row.id}
      staff={false}
      ended={ended && row.kind !== "scrimmage"}
    />
  );
}

function useAuthorizedFilm(
  team: string | undefined,
  staff: boolean,
  game?: string,
  enabled = true,
) {
  const { guild } = useWorkspace();
  const q = useQuery({
    ...honeQuery(guild, team ?? "", staff, game),
    enabled: enabled && !!team,
  });
  const data = q.data;
  if (!enabled) return null;
  // A pending access check is distinct from an unavailable report. Never
  // expose a cached report while the current viewer is being checked.
  if (!q.isFetchedAfterMount && q.isFetching && !q.error) return undefined;
  if (
    !data?.plus ||
    !data.hone ||
    !q.isFetchedAfterMount ||
    q.error ||
    data.guildId !== guild ||
    data.team !== team
  )
    return null;
  return data;
}

export function useCurrentFilmAccess(
  team: string | undefined,
  staff: boolean,
  game?: string,
  /** False for a team without Hone+: nothing is asked. */
  enabled = true,
) {
  const data = useAuthorizedFilm(team, staff, game, enabled);
  return data?.practice ? positionView(data, staff) : data;
}

export function HoneFooter({
  team,
  game,
  staff,
  ended,
}: {
  team: string;
  game: string;
  staff: boolean;
  ended?: boolean;
}) {
  const authorized = useAuthorizedFilm(team, staff, ended ? game : undefined);
  if (!authorized) return null;
  const role = staff ? undefined : gameReviewPosition(authorized, game);
  const data = authorized.practice
    ? positionView(authorized, staff, role)
    : authorized;
  const next = data.next?.id === game ? data.next : null;
  const report = data.evidence;
  const film = staff
    ? undefined
    : data.reviews?.find(
        (r) => r.gameId === game && r.personId === data.practice.self?.id,
      );
  const review = staff && !next ? rallyReview(data, game) : undefined;
  const prep = next ? briefing(data, staff) : undefined;
  // One visible count must describe the same decision as the cue below it.
  const finding = next
    ? prep?.focus
    : staff
      ? review?.finding
      : forGame(report?.personal ?? [], game).find(
          (f) => !film || roleOf(f) === film.role,
        );
  const cue = next
    ? prep?.cue
    : finding
      ? topics[finding.key].action
      : film?.plan.after;
  // A game can have a recording before there is a coaching report.
  const replay = data.replays?.find((r) => r.game === game);
  const hasReport =
    cue || film || review || (!staff && (next?.unit?.length ?? 0) > 1);
  // A skater without a matched shift may still have team findings. Never
  // use them as a personal finding, an individual cue or a jersey match.
  const teamOnly =
    !next &&
    !staff &&
    !hasReport &&
    forGame(report?.team ?? [], game).length > 0;
  const focus = gameFocus(data, staff, game)[0];
  // A replay or review alone never grants an upload. The current team
  // response must explicitly offer this action for this particular game.
  const action =
    ended &&
    data.eventAction?.game === game &&
    data.eventAction.section === (staff ? "video" : "camera")
      ? data.eventAction.section
      : undefined;
  if (!hasReport && !teamOnly && !replay && !focus && !action) return null;
  const times = report?.times?.find((t) => t.id === game);
  const mine =
    !staff && times?.players.find((p) => p.id === data.practice.self?.id);
  const control = mine
    ? mine.control
    : review?.section === "team" && times?.side
      ? times.clock[times.side]
      : 0;
  const context = next
    ? !staff && next.spot
    : film &&
      [iceTime(film), film.role === "skater" && plural(film.shifts, "shift")]
        .filter(Boolean)
        .join(", ");
  const sample = finding && sampleScope(finding, !!next);
  const puck =
    !next && control > 0 && `${sampleTime(control)} on puck in clips`;
  const section = next ? "prep" : (review?.section ?? "review");
  const label = {
    prep: staff ? SCOUTING : GAME_PREP,
    team: "Reviews",
    players: PLAYER_REVIEWS,
    scouting: "Game review",
    review: "Your game",
  }[section];
  return (
    <div className="hone-footer">
      {hasReport && (
        <HoneLink
          className="hone-footer-report"
          staff={staff}
          team={team}
          game={game}
          section={section}
          role={role}
        >
          <span className="hone-footer-title">
            <span>
              <span className="hone-footer-label">
                <HoneMark plus size={26} />
                {label}
              </span>
              {context && (
                <span className="hone-footer-context">{context}</span>
              )}
            </span>
            <ArrowUpRight size={18} aria-hidden />
          </span>
          {cue && cue !== focus?.cue && (
            <span className="hone-footer-cue">{cue}</span>
          )}
          {(finding || puck) && (
            <span className="hone-footer-stats">
              {finding && (
                <span>
                  {topics[finding.key].name}, <strong>{count(finding)}</strong>{" "}
                  {unitOf(finding.key, finding.seen)}
                </span>
              )}
              {sample && <span>{sample}</span>}
              {puck && <span>{puck}</span>}
            </span>
          )}
        </HoneLink>
      )}
      {teamOnly && (
        <HoneLink
          className="hone-footer-report"
          team={team}
          game={game}
          section="team"
          role={role}
        >
          <span className="hone-footer-title">
            <span className="hone-footer-label">
              <HoneMark plus size={26} />
              Reviews
            </span>
            <ArrowUpRight size={18} aria-hidden />
          </span>
        </HoneLink>
      )}
      {focus && (
        <HoneLink
          className="hone-footer-report"
          staff={staff}
          team={team}
          section="focus"
          role={role}
          detail={focus.detail}
        >
          <span className="hone-footer-title">
            <span>
              <span className="hone-footer-label">
                {!hasReport && !teamOnly && <HoneMark plus size={26} />}
                {focus.name}
              </span>
              <span className="hone-footer-context">{focus.title}</span>
            </span>
            <ArrowUpRight size={18} aria-hidden />
          </span>
          <span className="hone-footer-cue">{focus.cue}</span>
        </HoneLink>
      )}
      {replay && (
        <HoneLink
          className="hone-footer-action"
          staff={staff}
          team={team}
          section="replays"
          role={role}
          game={replay.id}
        >
          <Play size={17} aria-hidden />
          Watch replay
          <span className="hone-footer-context">{clock(replay.seconds)}</span>
        </HoneLink>
      )}
      {action && (
        <HoneLink
          className="hone-footer-action"
          staff={staff}
          team={team}
          section={action}
          game={game}
        >
          {staff ? (
            <Film size={17} aria-hidden />
          ) : (
            <Upload size={17} aria-hidden />
          )}
          {staff ? MANAGE_FILM : UPLOAD_GOALIE_CLIP}
        </HoneLink>
      )}
    </div>
  );
}
