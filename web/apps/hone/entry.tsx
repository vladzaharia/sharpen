import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import type { PlayerGameRow } from "../../../src/player/views";
import { briefing } from "../../../src/team/coaching/reads";
import { sampleTime } from "../../../src/team/coaching/time";
import { topics } from "../../../src/team/coaching/topics";
import { playerPaths } from "../../routes";
import { plural } from "../../team/format";
import { scopedSearch, useWorkspace } from "../../workspace";
import { usePlayerIdentity } from "../player/app";
import { clock, honeQuery, type Screen } from "./data";
import styles from "./entry.css?url";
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

export function HoneFooter({
  team,
  game,
  staff,
}: {
  team: string;
  game: string;
  staff: boolean;
}) {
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
  const next = data.next?.id === game ? data.next : null;
  const report = data.evidence;
  const film = data.reviews?.find((r) => r.gameId === game);
  const prep = briefing(data, staff);
  const findings = staff ? report?.team : report?.personal;
  const finding = next
    ? findings?.[0]
    : findings?.find((f) => f.games.some((g) => g.id === game));
  const sample = finding?.games.find((g) => g.id === game);
  const counter = prep?.counter;
  const cue = next
    ? prep?.cue
    : finding
      ? topics[finding.key].action
      : staff
        ? undefined
        : film?.plan.after;
  const times = report?.times?.find((t) => t.id === game);
  const mine =
    !staff && times?.players.find((p) => p.id === data.practice.self?.id);
  const control = mine
    ? mine.control
    : staff && times?.side
      ? times.clock[times.side]
      : 0;
  const meta = next
    ? [
        !staff && next.spot,
        counter &&
          `${counter.hits} of ${counter.seen} ${topics[counter.key].denom}`,
      ]
    : [
        !staff && film && `${clock(film.seconds)} on ice`,
        !staff && film && plural(film.shifts, "shift"),
        control > 0 && `${sampleTime(control)} on puck in clips`,
        finding &&
          sample &&
          `${topics[finding.key].name} · ${sample.hits} of ${sample.seen}`,
      ];
  if (!cue && !film && !sample) return null;
  const label = next
    ? staff
      ? "Opponent brief"
      : "Game prep"
    : staff
      ? "Team review"
      : "Your game";
  return (
    <HoneLink
      className="hone-footer"
      staff={staff}
      team={team}
      game={game}
      section={
        next ? "prep" : staff && finding ? "team" : staff ? "players" : "review"
      }
    >
      <link rel="stylesheet" href={styles} precedence="hone-entry" />
      <span className="hone-footer-title">
        <HoneMark plus size={26} />
        {label}
        <ArrowUpRight size={18} aria-hidden />
      </span>
      {meta.some(Boolean) && (
        <span className="hone-footer-stats">
          {meta.filter(Boolean).join(" · ")}
        </span>
      )}
      {cue && <span className="hone-footer-cue">{cue}</span>}
    </HoneLink>
  );
}
