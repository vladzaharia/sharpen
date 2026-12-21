import { Temporal } from "@js-temporal/polyfill";
import { Link, useSearch } from "@tanstack/react-router";
import { Plus, UserRoundPlus, UsersRound } from "lucide-react";
import { useState } from "react";
import { EVENT_ADD, OPPONENT_FALLBACK, SYNC_CHECKING } from "../../../src/copy";
import { Crest, DayBlock, SessionHero } from "../../brand";
import { RowMenu, RowMenuItem } from "../../row-menu";
import { clock, plural } from "../../team/format";
import { Badge, Button, InFlight } from "../../ui";

import { HoneFooter } from "../hone/entry";
import { AppPage } from "../shell";
import type { Home } from "./data";
import { EventItem, useTeamEvents } from "./events";
import {
  AddGameSheet,
  GameLayer,
  ListNudge,
  RestoreButton,
} from "./game-actions";
import { gameOutcome, lineupWords } from "./game-facts";
import { gameLink, rallyPlaceLink } from "./game-links";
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

function Day({ at, zone }: { at: number; zone: string }) {
  return <DayBlock weekday={weekday(at, zone)} date={zoned(at, zone).day} />;
}

/** "vs Wolves", with the opponent's crest. */
function Versus({
  line,
}: {
  line: Pick<Upcoming, "kind" | "opponent" | "opponentLogo" | "opponentColor">;
}) {
  if (line.kind === "practice") return <strong>Practice</strong>;
  return (
    <span className="gd-versus">
      <Crest
        team={{
          name: line.opponent || OPPONENT_FALLBACK,
          logoUrl: line.opponentLogo,
          colour: line.opponentColor,
        }}
        size={22}
        decorative
      />
      <strong>vs {line.opponent || OPPONENT_FALLBACK}</strong>
    </span>
  );
}

type Layer = { kind: "edit" | "cancel"; id: string } | null;

/** The team's games: coming up, called off and played, with Add game and the way to edit one. */
function GamesSection({
  home,
  guild,
  online,
}: {
  home: Home;
  guild: string;
  online: boolean;
}) {
  const scope = useSearch({ strict: false });
  const sync = useSyncNow(guild, home.csrf, home.team.id);
  const [adding, setAdding] = useState(false);
  const [layer, setLayer] = useState<Layer>(null);
  const zone = home.timeZone;
  const calledOff = new Set(home.calledOff.map((game) => game.id));
  const events = useTeamEvents({
    guild,
    team: home.team.id,
    timeZone: zone,
    serverClock: home.serverClock,
  });
  const selected = home.today;
  const today =
    selected && !home.played.some((game) => game.id === selected.id)
      ? { ...selected, opponent: String(selected.opponent ?? "") }
      : null;
  const coming = [
    ...(today && !home.upcoming.some((game) => game.id === today.id)
      ? [{ kind: "game" as const, game: today }]
      : []),
    ...home.upcoming.map((game) => ({ kind: "game" as const, game })),
    ...home.calledOff.map((game) => ({ kind: "game" as const, game })),
    ...events.rows.map((row) => ({ kind: "event" as const, row })),
  ].sort(
    (a, b) =>
      (a.kind === "game" ? a.game.startsAt : a.row.event.startsAt) -
      (b.kind === "game" ? b.game.startsAt : b.row.event.startsAt),
  );
  const empty = coming.length === 0 && home.played.length === 0;
  const open = (id: string, tab: "game" | "after" = "game") =>
    gameLink(scope, guild, { id, teamId: home.team.id }, tab, false);
  const gameTimeAndPlace = (
    game: Pick<Upcoming, "id" | "rink">,
    text: string,
  ) => {
    const place = rallyPlaceLink(guild, home.team.id, game, "list");
    return place ? (
      <small className="gd-game-place">
        <span>{text}</span>
        {place}
      </small>
    ) : (
      <small>{[text, game.rink].filter(Boolean).join(" · ")}</small>
    );
  };
  return (
    <>
      <section
        className={
          empty ? "gd-games-panel" : "player-panel gd-panel gd-games-panel"
        }
        data-empty={empty ? "" : undefined}
        aria-labelledby="games-head"
      >
        <header className="gd-panel-head">
          <h2 id="games-head" className={empty ? "sr-only" : undefined}>
            Games
          </h2>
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
                {EVENT_ADD}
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
              const title =
                game.kind === "practice"
                  ? "practice"
                  : `game vs ${game.opponent || OPPONENT_FALLBACK}`;
              return (
                <li
                  className="gd-game"
                  key={game.id}
                  data-off={off || undefined}
                >
                  <div className="gd-game-main">
                    <Day at={game.startsAt} zone={zone} />
                    <span className="gd-game-body">
                      <Link className="gd-game-title" {...open(game.id)}>
                        <Versus line={game} />
                      </Link>
                      {gameTimeAndPlace(game, clock(game.startsAt, zone))}
                      {standing && (
                        <small>
                          <span
                            data-tour={
                              game.id === home.upcoming[0]?.id
                                ? "gd-reply-counts"
                                : undefined
                            }
                          >
                            {standing.in} in
                          </span>{" "}
                          · {standing.noReply} no reply
                          {standing.lineupEnabled !== false &&
                            ` · ${lineupWords(standing.lineup)}`}
                        </small>
                      )}
                    </span>
                  </div>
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
                  <div className="gd-game-main">
                    <Day at={game.startsAt} zone={zone} />
                    <span className="gd-game-body">
                      <Link className="gd-game-title" {...open(game.id)}>
                        <Versus line={game} />
                      </Link>
                      {gameTimeAndPlace(
                        game,
                        gameOutcome(game, home.team, home.now, zone),
                      )}
                    </span>
                  </div>
                  {game.wrapUp && (
                    <span className="gd-game-end">
                      <Link
                        className="button button--secondary"
                        {...open(game.id, "after")}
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
          team={home.team.id}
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
        <h2 id="no-reply-head">No reply</h2>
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
                  replies={game.id === home.upcoming[0]?.id}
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
  return (
    <AppPage className="gd-page">
      {next ? (
        <Hero
          rinkAction={rallyPlaceLink(guild, home.team.id, next, "hero")}
          replies={
            online && (home.players || home.subs) ? next.standing : undefined
          }
          game={{
            ...next,
            team: home.team,
            timeZone: home.timeZone,
            serverClock: home.serverClock,
          }}
        />
      ) : (
        <SessionHero
          title="No upcoming games"
          facts={[
            { icon: UsersRound, text: plural(home.players, "player") },
            { icon: UserRoundPlus, text: plural(home.subs, "sub") },
          ]}
        />
      )}
      {next && home.team.hone === "plus" && (
        <HoneFooter staff team={home.team.id} game={next.id} />
      )}
      <div className="app-content gd-work">
        <div
          className="gd-frame"
          data-aside={
            home.upcoming.some((game) => game.standing.nudge.count)
              ? ""
              : undefined
          }
        >
          <GamesSection home={home} guild={guild} online={online} />
          <NoReplyPanel home={home} guild={guild} online={online} />
        </div>
      </div>
    </AppPage>
  );
}
