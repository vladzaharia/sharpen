import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import type { PlayerGameRow } from "../../../src/player/views";
import {
  briefing,
  count,
  forGame,
  roleOf,
} from "../../../src/team/coaching/reads";
import { sampleTime } from "../../../src/team/coaching/time";
import { topics } from "../../../src/team/coaching/topics";
import { playerPaths } from "../../routes";
import { plural } from "../../team/format";
import { scopedSearch, useWorkspace } from "../../workspace";
import { usePlayerIdentity } from "../player/app";
import { rallyReview, sampleScope } from "./card";
import { honeQuery, iceTime, type Screen } from "./data";
import { HoneMark } from "./mark";

export function HoneLink({
  staff = false,
  team,
  section,
  game,
  player,
  children,
  className = "button button--quiet",
}: {
  staff?: boolean;
  team: string;
  section: Screen;
  game?: string;
  player?: string;
  children: ReactNode;
  className?: string;
}) {
  const { guild } = useWorkspace();
  const search = scopedSearch(useSearch({ strict: false }), guild, {
    team,
    section: String(section),
    game,
    player,
  });
  return staff ? (
    <Link
      className={className}
      to="/apps/gameday/team/$view"
      params={{ view: "hone" }}
      search={search}
    >
      {children}
    </Link>
  ) : (
    <Link className={className} to={playerPaths.hone} search={search}>
      {children}
    </Link>
  );
}

export function PlayerCoach({ row }: { row: PlayerGameRow }) {
  const me = usePlayerIdentity();
  const enabled =
    me.data?.teams.find((t) => t.id === row.teamId)?.hone === "plus";
  if (row.guest || !enabled) return null;
  return <HoneFooter team={row.teamId} game={row.id} staff={false} />;
}

export function useCurrentFilmAccess(team: string, staff: boolean) {
  const { guild } = useWorkspace();
  const q = useQuery(honeQuery(guild, team, staff));
  const data = q.data;
  if (
    !data?.plus ||
    !q.isFetchedAfterMount ||
    q.error ||
    data.guildId !== guild ||
    data.team !== team
  )
    return null;
  return data;
}

export function HoneFooter({
  team,
  game,
  staff,
}: {
  team: string;
  game: string;
  staff: boolean;
}) {
  const data = useCurrentFilmAccess(team, staff);
  if (!data) return null;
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
  if (!cue && !film && !review) return null;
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
        .join(" · ");
  const sample = finding && sampleScope(finding, !!next);
  const puck =
    !next && control > 0 && `${sampleTime(control)} on puck in clips`;
  const section = next ? "prep" : (review?.section ?? "review");
  const label = {
    prep: staff ? "Opponent brief" : "Game prep",
    team: "Team review",
    players: "Player coaching",
    scouting: "Game review",
    review: "Your game",
  }[section];
  return (
    <HoneLink
      className="hone-footer"
      staff={staff}
      team={team}
      game={game}
      section={section}
    >
      <span className="hone-footer-title">
        <span>
          <span className="hone-footer-label">
            <HoneMark plus size={26} />
            {label}
          </span>
          {context && <span className="hone-footer-context">{context}</span>}
        </span>
        <ArrowUpRight size={18} aria-hidden />
      </span>
      {cue && <span className="hone-footer-cue">{cue}</span>}
      {(finding || puck) && (
        <span className="hone-footer-stats">
          {finding && (
            <span>
              {topics[finding.key].name} · <strong>{count(finding)}</strong>
            </span>
          )}
          {sample && <span>{sample}</span>}
          {puck && <span>{puck}</span>}
        </span>
      )}
    </HoneLink>
  );
}
