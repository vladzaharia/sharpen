import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Shirt } from "lucide-react";
import { type CSSProperties, type ReactNode, useEffect, useRef } from "react";
import { Failure, Group } from "../../../packages/ui/src";
import { SUSPENDED } from "../../../src/copy";
import type { GamedayPlayer } from "../../../src/team/gameday-home";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { ApiError } from "../../client";
import { Art, Foot, Scrub, ScrubWaits, Sums } from "../../parts/season/card";
import { figureOf, inGoal, lastGamesOf, lineOf } from "../../parts/season/log";
import type { Look } from "../../parts/season/look";
import {
  Crew,
  LastGames,
  NextRow,
  togetherWords,
  useArrival,
} from "../../parts/season/person";
import { Styles } from "../../shell/styles";
import { Badge } from "../../ui";
import { gamesQuery, personQuery } from "../player/api";
import person from "../player/person.css?url";
import { AlternateSwitch } from "./alternate";
import { retryRead } from "./data";
import { ReliabilityRows } from "./duties";
import { PhoneRow } from "./phone";
import { PlayerDiscipline } from "./player-discipline";
import { RosterFrame, usePlayerLink } from "./roster";
import { positionWords, rankWord, stripName } from "./roster-words";
import { RemovePlayer } from "./team-ops";

/** One player: how to reach them first, and what a Captain keeps about them beside it. */
export function PlayerPage({
  player,
  players,
  me,
  look,
  guild,
  csrf,
  team,
  open,
  onClose,
  children,
}: {
  player: GamedayPlayer;
  players: GamedayPlayer[];
  me?: string | null;
  look: Look;
  guild: string;
  csrf: string;
  team: string;
  open: (id: string) => void;
  onClose: () => void;
  /** The newest report, for a team that has them. */
  children?: ReactNode;
}) {
  const id = player.personId;
  const card = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    title.current?.focus({ preventScroll: true });
  }, []);
  useArrival(card, id);
  const to = usePlayerLink(open);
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
  // One word beside the sweater; the rest stand under Record.
  const first = positionWords({
    ...player,
    positions: player.positions.slice(0, 1),
  });
  // The large word says the position while there are no numbers.
  const beside = line || waits ? first : rank;
  return (
    <>
      <Styles href={person} />
      <RosterFrame
        title={player.name}
        of={id}
        paint={look.hero}
        line={
          <>
            {line && season && <p>{season}</p>}
            {player.suspended && <Badge tone="warning">{SUSPENDED}</Badge>}
          </>
        }
        action={
          <button type="button" className="rally-roster__all" onClick={onClose}>
            <Shirt aria-hidden />
            All {players.length}
          </button>
        }
        beside={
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
            <Group name="Record">
              {names && (
                <AlternateSwitch
                  key={id}
                  guild={guild}
                  team={team}
                  player={player}
                />
              )}
              <dl className="rally-roster__facts">
                {rank && !names && (
                  <div>
                    <dt>Rank</dt>
                    <dd>{rank}</dd>
                  </div>
                )}
                {positions && (
                  <div>
                    <dt>
                      {player.positions.length > 1 ? "Positions" : "Position"}
                    </dt>
                    <dd>{positions}</dd>
                  </div>
                )}
                <ReliabilityRows guild={guild} team={team} personId={id} />
              </dl>
            </Group>
            <PlayerDiscipline guild={guild} team={team} personId={id} />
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
        }
      >
        {failed && (
          <Failure
            error="Couldn’t load the season."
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
              named={
                <h2
                  className="stride-season__card-named"
                  style={
                    {
                      "--long": player.name.length + (beside?.length ?? 0) * 0.6,
                    } as CSSProperties
                  }
                  ref={title}
                  tabIndex={-1}
                >
                  {player.name} {beside && <small>{beside}</small>}
                </h2>
              }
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
                  name: mate.personId === me ? "You" : stripName(mate, players),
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
      </RosterFrame>
    </>
  );
}
