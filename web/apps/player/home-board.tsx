import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { matchupName } from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import { RinkPlace } from "../../rinks/place";
import { playerPaths } from "../../routes";
import { scopedSearch, useWorkspace } from "../../workspace";
import { calendarDay } from "../calendar/dates";
import { CalendarRow } from "../calendar/row";
import type { PlayerHome, PlayerMe, Read } from "./api";
import { GameDetailsLink, gamePlaceLink } from "./game-link";
import { HomeFilm } from "./home-film";
import { LastGames, Stats, statsFor } from "./season";
import { dateShort, GameResult, GameStatusBadge, myLineWords } from "./shared";
import { SubAvailability } from "./sub-availability";

function OpenIce({ data, now }: { data: PlayerHome; now: number }) {
  const scope = useWorkspace();
  const openings = data.availableIce?.filter((s) => s.startsAt > now);
  if (!moduleOn(scope, "stick-puck") || !openings?.length) return null;
  return (
    <section className="player-board__section">
      <h2>Find ice</h2>
      <ul className="player-rows calendar-list" aria-label="Find ice">
        {openings.map((s) => {
          const place = [s.rinkName, s.surface].filter(Boolean).join(" · ");
          return (
            <CalendarRow
              key={`${s.rinkId}-${s.rinkName}-${s.kind}-${s.startsAt}-${s.group}`}
              now={now}
              startsAt={s.startsAt}
              endsAt={s.endsAt}
              timeZone={data.timeZone}
              title={s.kindName}
              team={s.group}
              place={place}
              placeAction={
                <RinkPlace
                  rink={s.rinkName}
                  rinkId={s.rinkId}
                  surface={s.surface}
                >
                  {place}
                </RinkPlace>
              }
              link={(body) => (
                <Link
                  to={playerPaths.schedule}
                  search={(search) =>
                    scopedSearch(search, scope.guild, {
                      day: calendarDay(s.startsAt, data.timeZone),
                      view: "agenda",
                      mode: "all",
                      types: s.kind,
                      rinks: s.rinkId,
                    })
                  }
                >
                  {body}
                </Link>
              )}
            />
          );
        })}
      </ul>
    </section>
  );
}

function LastResult({ row }: { row: NonNullable<PlayerHome["lastGame"]> }) {
  const words = myLineWords(row.myLine);
  return (
    <section className="player-board__section">
      <h2>{row.kind === "practice" ? "Last practice" : "Last game"}</h2>
      <GameDetailsLink
        className="player-board__match"
        gameId={row.id}
        origin="home"
      >
        <span className="player-board__labels">
          <b>{matchupName(row.teamName, row)}</b>
          <time dateTime={new Date(row.startsAt * 1000).toISOString()}>
            {dateShort(row.startsAt, row.timeZone)}
          </time>
          <GameStatusBadge row={row} />
        </span>
        <span className="player-board__labels player-board__score">
          <b>
            <GameResult row={row} />
          </b>
          {words && <span>{words}</span>}
        </span>
        <ChevronRight size={18} aria-hidden />
      </GameDetailsLink>
      {gamePlaceLink(row, "home", row.rink)}
    </section>
  );
}

function Results({
  data,
  me,
  featured,
  split,
}: {
  data: PlayerHome;
  me: PlayerMe;
  featured?: string;
  split: boolean;
}) {
  const clubs = me.teams.filter((t) =>
    data.teams.some((team) => team.id === t.id),
  );
  if (!clubs.length) return null;
  const mine = ({ teamId }: { teamId: string }) =>
    clubs.some((team) => team.id === teamId);
  const line = statsFor({ ...me, stats: (me.stats ?? []).filter(mine) });
  const last = data.hero?.stage === "final" ? undefined : data.lastGame?.id;
  const recent = (me.lastGames ?? [])
    .filter(mine)
    .filter((g) => g.gameId !== featured && g.gameId !== last)
    .slice(0, 3);
  if (!line && !recent.length) return null;
  const results = (
    <>
      {line && (
        <section className="player-board__section">
          <h2>My stats</h2>
          <Stats person={me} line={line} />
        </section>
      )}
      <LastGames
        games={recent}
        clubs={clubs}
        zone={data.timeZone}
        origin="home"
      />
    </>
  );
  return split ? (
    results
  ) : (
    <div className="player-board__season">{results}</div>
  );
}

export function HomeBoard({
  data,
  me,
  now,
  featured,
  last,
  children,
}: {
  data: PlayerHome;
  me?: Read<PlayerMe>;
  now: number;
  featured?: string;
  last: PlayerHome["lastGame"];
  children?: ReactNode;
}) {
  return (
    <div className="player-board">
      {children}
      {!featured && <HomeFilm teams={data.teams} me={me} />}
      {last && <LastResult row={last} />}
      {me?.registered && me.personId && (
        <Results
          data={data}
          me={me}
          featured={featured}
          split={!!last || (!!featured && !data.availableIce?.length)}
        />
      )}
      <OpenIce data={data} now={now} />
      {!featured &&
        me?.registered &&
        me.personId &&
        me.prefs &&
        me.prefs.subRequests !== "off" && (
          <SubAvailability key={me.personId} data={me} />
        )}
    </div>
  );
}
