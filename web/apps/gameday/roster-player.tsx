import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useRef } from "react";
import { Failure, Group } from "../../../packages/ui/src";
import { paintProps } from "../../../packages/ui/src/paint";
import { SUSPENDED } from "../../../src/copy";
import type { GamedayPlayer } from "../../../src/team/gameday-home";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { ApiError, get } from "../../client";
import { Art, Foot, Scrub, ScrubWaits, Sums } from "../../parts/season/card";
import { FilmSeason, type OnFilm } from "../../parts/season/film";
import { figureOf, inGoal, lastGamesOf, lineOf } from "../../parts/season/log";
import type { Look } from "../../parts/season/look";
import {
  Crew,
  LastGames,
  NextRow,
  togetherWords,
  useArrival,
} from "../../parts/season/person";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { gamesQuery, personQuery } from "../player/api";
import person from "../player/person.css?url";
import seasonCss from "../player/season.css?url";
import { AlternateSwitch } from "./alternate";
import { disciplineQuery, retryRead, todayKey } from "./data";
import { ReliabilityRows } from "./duties";
import { PhoneRow } from "./phone";
import { usePlayerLink } from "./roster";
import { positionWords, rankWord, stripName } from "./roster-words";
import { SuspensionRows } from "./suspension-row";
import { RemovePlayer } from "./team-ops";

/** One player at the side: how to reach them first, then what a Captain keeps about them. */
export function PlayerCard({
  player,
  players,
  me,
  look,
  guild,
  csrf,
  team,
  onClose,
  plus = false,
  children,
}: {
  player: GamedayPlayer;
  players: GamedayPlayer[];
  me?: string | null;
  look: Look;
  guild: string;
  csrf: string;
  team: string;
  onClose: () => void;
  /** A Captain or Alternate of a team with Hone+: the player's figures from film. */
  plus?: boolean;
  /** The newest report, for a team that has them. */
  children?: ReactNode;
}) {
  const id = player.personId;
  const card = useRef<HTMLDivElement>(null);
  useArrival(card, id);
  const to = usePlayerLink();
  const read = useQuery({ ...personQuery(guild, id), retry: retryRead });
  const profile = read.data;
  const line = profile ? lineOf(profile.stats, team) : null;
  const goalie = !!line && inGoal(profile?.kind ?? null, line);
  const games = profile
    ? lastGamesOf(
        profile.lastGames.filter((game) => game.teamId === team),
        profile.timeZone ?? DEFAULT_TIMEZONE,
      ).slice(-5)
    : [];
  const together = profile?.nextTogether;
  const season = useQuery({
    ...gamesQuery(guild, { segment: "leaders", team }),
    enabled: !!line,
    select: ({ seasons }) => seasons?.[0]?.name,
  }).data;
  const mine = id === me;
  /** Without a signal nothing comes. */
  const waits = read.isPending && !read.isPaused;
  // Someone the league does not know yet has no numbers. That is no failure.
  const failed =
    read.isError &&
    !(read.error instanceof ApiError && read.error.status === 404);
  const rank = rankWord(player);
  // A Captain names Alternates among the others on the team who are not Captains.
  const names =
    !mine &&
    players.some((mate) => mate.personId === me && mate.rank === "captain") &&
    (player.rank === "player" || player.rank === "alternate");
  const positions = positionWords(player);
  // One word beside the sweater; the rest stand under Role.
  const first = positionWords({
    ...player,
    positions: player.positions.slice(0, 1),
  });
  // The large word says the position while there are no numbers.
  const beside = line || waits ? first : rank;
  const role = {
    // The word by the name says it already.
    rank: names || beside === rank ? null : rank,
    // The first one is on the field.
    positions: player.positions.length > 1 ? positions : null,
  };
  const suspensions = useQuery(disciplineQuery(guild, team));
  const boxed = (suspensions.data?.open ?? []).filter(
    ({ personId }) => personId === id,
  );
  // The same read as the rows below: whether there is anything to say.
  const answers = useQuery({
    queryKey: [...todayKey(guild), "reliability", team, id],
    queryFn: ({ signal }) =>
      get<{ reliability: { of: number; played: number } } & OnFilm>(
        "/api/gameday/bench/reliability",
        { guild, values: { team, person: id }, signal },
      ),
    retry: false,
  });
  const tally = answers.data?.reliability;
  const answered = !!tally && (tally.of > 0 || tally.played > 0);
  const reading = [read, suspensions, answers].some(
    ({ isPending, isPaused }) => isPending && !isPaused,
  );
  const hasRole = names || !!role.rank || !!role.positions;
  // With nothing to keep about them, nothing stands beside them.
  const kept =
    reading ||
    !!together ||
    games.length > 0 ||
    !!children ||
    answered ||
    boxed.length > 0 ||
    hasRole ||
    player.removable;
  return (
    <Task title={player.name} fact={beside} paint="steel" onClose={onClose}>
      <Styles href={person} />
      <Styles href={seasonCss} />
      <div className="stride-season rally-roster rally-player">
        {(player.suspended || (line && season)) && (
          <p className="rally-roster__season">
            {line && season}
            {player.suspended && (
              <strong className="rally-roster__tag" data-paint="warning">
                {SUSPENDED}
              </strong>
            )}
          </p>
        )}
        <div className="stride-season__hero" {...paintProps(look.hero)}>
          {failed && (
            <Failure
              error="Couldn’t load the season"
              retry={() => void read.refetch()}
            />
          )}
          <div
            className="stride-season__card"
            aria-busy={waits || undefined}
            ref={card}
          >
            <div className="stride-season__card-side" data-side>
              <Art
                key={id}
                figure={
                  line
                    ? figureOf(line, goalie)
                    : waits
                      ? undefined
                      : { number: player.number, of: first }
                }
                person={{ name: player.name, numeral: player.number }}
                colors={look.light}
              />
              <Foot look={look}>
                {line && <Sums line={line} goalie={goalie} />}
                {line && games.length > 0 ? (
                  <Scrub
                    key={`${id}/${team}`}
                    games={games}
                    goalie={goalie}
                    played={line.games}
                  />
                ) : (
                  (line || waits) && <ScrubWaits sums={waits} />
                )}
                <div className="rally-roster__reach">
                  <PhoneRow
                    key={id}
                    guild={guild}
                    csrf={csrf}
                    team={team}
                    personId={id}
                    mine={mine}
                  />
                </div>
                <Crew
                  mates={players.map((mate) => ({
                    personId: mate.personId,
                    name:
                      mate.personId === me ? "You" : stripName(mate, players),
                    numeral: mate.number,
                  }))}
                  current={id}
                  link={(personId, rest) => (
                    <Link {...rest} {...to(personId)} resetScroll={false} />
                  )}
                />
              </Foot>
            </div>
          </div>
        </div>
        {kept && (
          <div className="stride-season__rest">
            <div className="rally-roster__beside">
              {profile && together && (
                <NextRow
                  name={mine ? "Next" : togetherWords(together.game.kind)}
                  game={together.game}
                  answer={together.answer}
                  mine={mine}
                  serverClock={profile.serverClock}
                />
              )}
              <LastGames games={games} clubs={[]} />
              {children}
              {answered && (
                <Group name="Record">
                  <dl className="rally-roster__facts">
                    <ReliabilityRows guild={guild} team={team} personId={id} />
                  </dl>
                </Group>
              )}
              {boxed.length > 0 && (
                <SuspensionRows guild={guild} team={team} rows={boxed} />
              )}
              {hasRole && (
                <Group name="Role">
                  {names && (
                    <AlternateSwitch
                      key={id}
                      guild={guild}
                      team={team}
                      player={player}
                    />
                  )}
                  {(role.rank || role.positions) && (
                    <dl className="rally-roster__facts">
                      {role.rank && (
                        <div>
                          <dt>Rank</dt>
                          <dd>{role.rank}</dd>
                        </div>
                      )}
                      {role.positions && (
                        <div>
                          <dt>Positions</dt>
                          <dd>{role.positions}</dd>
                        </div>
                      )}
                    </dl>
                  )}
                </Group>
              )}
              {player.removable && (
                <RemovePlayer
                  key={id}
                  guild={guild}
                  team={team}
                  personId={id}
                  name={player.name}
                  onRemoved={onClose}
                />
              )}
            </div>
          </div>
        )}
        {/* Last: it may come late. */}
        {plus && (
          <FilmSeason
            key={id}
            app="gameday"
            about="player"
            guild={guild}
            team={team}
            person={id}
            onFilm={answers.data?.onFilm}
          />
        )}
      </div>
    </Task>
  );
}
