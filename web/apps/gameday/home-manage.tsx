import { Temporal } from "@js-temporal/polyfill";
import { Link } from "@tanstack/react-router";
import { ChevronRight, Plus } from "lucide-react";
import { useState } from "react";
import { EVENT_ADD, SUBS, SYNC_CHECKING } from "../../../src/copy";
import { Crest, DayBlock } from "../../brand";
import { RowMenu, RowMenuItem } from "../../row-menu";
import { clock, plural } from "../../team/format";
import { Badge, Button, InFlight } from "../../ui";
import { scopedSearch } from "../../workspace";
import type { Home } from "./data";
import { EventItem, useTeamEvents } from "./events";
import {
  AddGameSheet,
  GameLayer,
  ListNudge,
  RestoreButton,
} from "./game-actions";
import { Hero } from "./hero";
import { Jersey } from "./parts";
import { SyncNowItem, useSyncNow } from "./team-ops";

const SHOWN_NUDGED = 2;

type Upcoming = Home["upcoming"][number];
type Called = Home["calledOff"][number];
type Played = Home["played"][number];

const zoned = (seconds: number, zone: string) =>
  Temporal.Instant.fromEpochMilliseconds(seconds * 1000).toZonedDateTimeISO(
    zone,
  );
const weekday = (seconds: number, zone: string) =>
  ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][
    zoned(seconds, zone).dayOfWeek - 1
  ] ?? "";

const daysUntil = (seconds: number, zone: string) =>
  Temporal.Now.plainDateISO(zone).until(zoned(seconds, zone).toPlainDate(), {
    largestUnit: "days",
  }).days;

function Day({ at, zone }: { at: number; zone: string }) {
  return <DayBlock weekday={weekday(at, zone)} date={zoned(at, zone).day} />;
}

/** "vs Wolves", with the opponent's crest. */
function Versus({
  line,
}: {
  line: { opponent: string; opponentLogo: string | null };
}) {
  return (
    <span className="gd-versus">
      <Crest
        team={{ name: line.opponent || "?", logoUrl: line.opponentLogo }}
        size={22}
        decorative
      />
      <strong>vs {line.opponent || "TBD"}</strong>
    </span>
  );
}

const lineupWords = (lineup: Upcoming["standing"]["lineup"]) =>
  lineup === "published"
    ? "Lineup published"
    : lineup === "draft"
      ? "Draft lineup"
      : "No lineup yet";

type Layer = { kind: "edit" | "cancel"; id: string } | null;

/** The team's games: coming up, called off and played, with Add game and the way to edit one. */
export function GamesSection({
  home,
  guild,
  online,
  players = false,
}: {
  home: Home;
  guild: string;
  online: boolean;
  /** Show the way to Players at the foot of the panel. */
  players?: boolean;
}) {
  const sync = useSyncNow(guild, home.csrf, home.team.id);
  const [adding, setAdding] = useState(false);
  const [layer, setLayer] = useState<Layer>(null);
  const zone = home.timeZone;
  const calledOff = new Set(home.calledOff.map((game) => game.id));
  const events = useTeamEvents({
    guild,
    team: home.team.id,
    timeZone: zone,
  });
  const coming = [
    ...home.upcoming.map((game) => ({ kind: "game" as const, game })),
    ...home.calledOff.map((game) => ({ kind: "game" as const, game })),
    ...events.rows.map((row) => ({ kind: "event" as const, row })),
  ].sort(
    (a, b) =>
      (a.kind === "game" ? a.game.startsAt : a.row.event.startsAt) -
      (b.kind === "game" ? b.game.startsAt : b.row.event.startsAt),
  );
  const open = (id: string, search: Record<string, string> = {}) => ({
    to: "/apps/gameday/$gameId" as const,
    params: { gameId: id },
    search: scopedSearch({}, guild, search),
  });
  return (
    <>
      <section
        className="player-panel gd-panel gd-games-panel"
        aria-labelledby="games-head"
      >
        <header className="gd-panel-head">
          <h3 id="games-head">Games</h3>
          {home.leagueLinked && (
            <span className="gd-sync-state">
              {sync.waiting && <InFlight>{SYNC_CHECKING}</InFlight>}
            </span>
          )}
          <span className="gd-panel-actions">
            <Button
              variant="primary"
              disabled={!online}
              onClick={() => setAdding(true)}
            >
              <Plus size={16} aria-hidden /> Add game
            </Button>
            {home.leagueLinked ? (
              <RowMenu label="More games actions">
                <RowMenuItem disabled={events.denied} onClick={events.add}>
                  <Plus size={16} aria-hidden /> {EVENT_ADD}
                </RowMenuItem>
                <SyncNowItem sync={sync} />
              </RowMenu>
            ) : (
              <Button disabled={events.denied} onClick={events.add}>
                <Plus size={16} aria-hidden /> {EVENT_ADD}
              </Button>
            )}
          </span>
        </header>
        {events.failure}
        {coming.length > 0 && (
          <ul className="gd-game-list">
            {coming.map((item) => {
              if (item.kind === "event")
                return (
                  <EventItem
                    key={item.row.event.id}
                    row={item.row}
                    zone={zone}
                    onEdit={() => events.edit(item.row.event.id)}
                  />
                );
              const game = item.game;
              const off = calledOff.has(game.id);
              const standing = off ? null : (game as Upcoming).standing;
              const title = `game vs ${game.opponent || "TBD"}`;
              return (
                <li
                  className="gd-game"
                  key={game.id}
                  data-off={off || undefined}
                >
                  <Link className="gd-game-main" {...open(game.id)}>
                    <Day at={game.startsAt} zone={zone} />
                    <span className="gd-game-body">
                      <Versus line={game} />
                      <small>
                        {[clock(game.startsAt, zone), game.rink]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                      {standing && (
                        <small>
                          {standing.in} in · {standing.noReply} no reply ·{" "}
                          {lineupWords(standing.lineup)}
                        </small>
                      )}
                    </span>
                  </Link>
                  <span className="gd-game-end">
                    {standing && !standing.hasGoalie && (
                      <Badge tone="warning">No goalie</Badge>
                    )}
                    {off && (
                      <Badge>
                        {game.status === "postponed"
                          ? "Postponed"
                          : "Cancelled"}
                      </Badge>
                    )}
                    {off ? (
                      (game as Called).restorable && (
                        <RestoreButton
                          gameId={game.id}
                          guild={guild}
                          online={online}
                        />
                      )
                    ) : (
                      <Button
                        disabled={!online}
                        aria-label={`Edit ${title}`}
                        onClick={() => setLayer({ kind: "edit", id: game.id })}
                      >
                        Edit
                      </Button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {home.played.length > 0 && (
          <>
            <h4 className="gd-sublabel">Played</h4>
            <ul className="gd-game-list">
              {home.played.map((game: Played) => (
                <li className="gd-game" key={game.id}>
                  <Link className="gd-game-main" {...open(game.id)}>
                    <Day at={game.startsAt} zone={zone} />
                    <span className="gd-game-body">
                      {game.result?.result ? (
                        <span className="gd-versus">
                          <strong>
                            {String(game.result.result)}{" "}
                            {String(game.result.goalsFor ?? "")}–
                            {String(game.result.goalsAgainst ?? "")}
                          </strong>
                          <Crest
                            team={{
                              name: game.opponent || "?",
                              logoUrl: game.opponentLogo,
                            }}
                            size={22}
                            decorative
                          />
                        </span>
                      ) : (
                        <Versus line={game} />
                      )}
                      <small>{game.rink}</small>
                    </span>
                  </Link>
                  {game.wrapUp && (
                    <span className="gd-game-end">
                      <Link
                        className="button button--secondary"
                        {...open(game.id, { tab: "after" })}
                      >
                        Wrap-up
                      </Link>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
        {players && (
          <Link
            className="gd-nav-row gd-nav-row--foot"
            to="/apps/gameday/team/$view"
            params={{ view: "subs" }}
            search={scopedSearch({}, guild, { team: home.team.id })}
          >
            <strong>{SUBS}</strong>
            <span className="gd-count">{home.subs}</span>
            <ChevronRight size={18} aria-hidden />
          </Link>
        )}
        {players && (
          <Link
            className="gd-nav-row gd-nav-row--foot"
            to="/apps/gameday/team/$view"
            params={{ view: "players" }}
            search={scopedSearch({}, guild, { team: home.team.id })}
          >
            <strong>Players</strong>
            <span className="gd-count">{home.players}</span>
            <ChevronRight size={18} aria-hidden />
          </Link>
        )}
      </section>
      {events.layers}
      {adding && (
        <AddGameSheet
          guild={guild}
          teamId={home.team.id}
          stay
          onClose={() => setAdding(false)}
        />
      )}
      {layer && (
        <GameLayer
          kind={layer.kind}
          id={layer.id}
          guild={guild}
          onKind={(kind) => setLayer({ ...layer, kind })}
          onClose={() => setLayer(null)}
        />
      )}
    </>
  );
}

/** Games whose players have not all replied, each with who a nudge would reach. */
function NoReplyPanel({
  home,
  guild,
  online,
}: {
  home: Home;
  guild: string;
  online: boolean;
}) {
  const rows = home.upcoming.filter((game) => game.standing.nudge.count > 0);
  if (!rows.length) return null;
  return (
    <section className="player-panel gd-panel" aria-labelledby="no-reply-head">
      <header className="gd-panel-head">
        <h3 id="no-reply-head">No reply</h3>
      </header>
      <ul className="gd-game-list">
        {rows.map((game) => {
          const { nudge } = game.standing;
          const more =
            nudge.count - Math.min(nudge.people.length, SHOWN_NUDGED);
          return (
            <li className="gd-game" key={game.id}>
              <span className="gd-game-main">
                <Day at={game.startsAt} zone={home.timeZone} />
                <span className="gd-cells">
                  {nudge.people.slice(0, SHOWN_NUDGED).map((person) => (
                    <span key={person.id} className="gd-cell">
                      <Jersey number={person.number} size={24} />
                      <span>{person.name}</span>
                    </span>
                  ))}
                  {more > 0 && <span className="gd-more">+{more}</span>}
                </span>
              </span>
              <span className="gd-game-end">
                <ListNudge
                  gameId={game.id}
                  count={nudge.count}
                  guild={guild}
                  timeZone={home.timeZone}
                  online={online}
                />
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Home on a day with no game: when the next one is, the games, and who has not replied. */
export function HomeManage({
  home,
  guild,
  online,
}: {
  home: Home;
  guild: string;
  online: boolean;
}) {
  const next = home.upcoming[0];
  const days = next ? daysUntil(next.startsAt, home.timeZone) : null;
  return (
    <>
      {next && days === 1 ? (
        <div className="gd-hero">
          <Hero
            game={{
              team: home.team,
              opponent: next.opponent,
              opponentLogo: next.opponentLogo,
              startsAt: next.startsAt,
              timeZone: home.timeZone,
              rink: next.rink,
            }}
          />
        </div>
      ) : (
        <header className="gd-quiet">
          <h2>
            {days === null
              ? "No upcoming games"
              : days > 1
                ? `Next game in ${plural(days, "day")}`
                : "No game today"}
          </h2>
        </header>
      )}
      <GamesSection home={home} guild={guild} online={online} players />
      <NoReplyPanel home={home} guild={guild} online={online} />
    </>
  );
}
