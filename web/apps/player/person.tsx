import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronDown, Shirt } from "lucide-react";
import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Crest,
  Failure,
  Group,
  ListRow,
  Plate,
  RowList,
  Sweater,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { move } from "../../../packages/ui/src/motion";
import { Poster } from "../../../packages/ui/src/poster";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { ApiError } from "../../client";
import { playerPaths } from "../../routes";
import { BlockButton, Blocked, useBlocked } from "../../shell/account/block";
import { Styles } from "../../shell/styles";
import { type PlayerProfile, personQuery, type Read } from "./api";
import { usePlayerIdentity } from "./app";
import { GameDetailsLink } from "./game-link";
import styles from "./person.css?url";
import { FailedStrip } from "./season";
import { NextRow, positionWords } from "./season-beside";
import { Art, Foot, lineWords, Scrub, ScrubWaits, Sums } from "./season-card";
import { SeasonFrame } from "./season-frame";
import {
  figureOf,
  inGoal,
  lastGamesOf,
  lineOf,
  type SeasonGame,
} from "./season-log";
import { lookOf } from "./season-look";
import { useSeasonPlace } from "./season-read";
import { PickTask } from "./season-tasks";
import { type Mates, useMates } from "./season-team";
import { type ClubSearch, clubSearch, dateShort } from "./shared";

const TITLE = "Player";
const togetherWords = (kind: string) =>
  kind === "practice" ? "Next practice together" : "Next game together";

export function PersonPage({ id }: { id: string }) {
  const { guild, team } = useSeasonPlace();
  const person = useQuery(personQuery(guild, id));
  const mine = usePlayerIdentity().data;
  if (person.data)
    return (
      <Ready
        person={person.data}
        retry={person.isError ? () => void person.refetch() : undefined}
      />
    );
  const look = lookOf(
    mine?.teams.find((entry) => entry.id === team) ?? mine?.teams[0],
    false,
  );
  const gone = person.error instanceof ApiError && person.error.status === 404;
  return (
    <SeasonFrame
      of={id}
      title={TITLE}
      view="team"
      paint={gone ? "steel" : look.hero}
      waits={!person.isError}
      picked={team}
      team={mine?.teams.find((entry) => entry.id === team) ?? mine?.teams[0]}
    >
      {gone ? (
        <div className="stride-season__none">
          <Sweater number="" colors={look.dark} />
          <Poster as="h2" lines={["Not found"]} cap={0.16} />
          <div className="stride-season__stand">
            <Link
              to={playerPaths.profile}
              search={clubSearch(guild, { view: "team" })}
              className={buttonClass({
                variant: "primary",
                size: "big",
                wide: true,
              })}
            >
              Back to the team
            </Link>
          </div>
        </div>
      ) : person.isError ? (
        <div className="stride-season__none">
          <Failure error={person.error} retry={() => void person.refetch()} />
        </div>
      ) : (
        <div className="stride-season__card" aria-busy="true">
          <div className="stride-season__card-side" data-side>
            <span className="sr-only">Loading</span>
            <Art person={{ name: "", numeral: "" }} colors={look.light} />
            <Foot look={look}>
              <ScrubWaits sums />
            </Foot>
          </div>
        </div>
      )}
    </SeasonFrame>
  );
}

function Ready({
  person,
  retry,
}: {
  person: Read<PlayerProfile>;
  /** A refresh failed: what is shown is what was last read. */
  retry?: () => void;
}) {
  const { guild, team: wanted, search } = useSeasonPlace();
  const { data: mine } = usePlayerIdentity();
  const [picking, setPicking] = useState(false);
  const clubs = person.teams;
  const team = clubs.find(({ id }) => id === wanted)?.id;
  const club = clubs.find(({ id }) => id === team) ?? clubs[0];
  const kit = mine?.teams.find(({ id }) => id === club?.id);
  const look = lookOf(kit, false);
  const mates = useMates(club?.id);
  const line = lineOf(person.stats, team);
  const goalie = !!line && inGoal(person.kind, line);
  const zone = person.timeZone ?? DEFAULT_TIMEZONE;
  const games = lastGamesOf(
    person.lastGames.filter((game) => !team || game.teamId === team),
    zone,
  ).slice(-10);
  const numeral =
    (club && "numeral" in club && typeof club.numeral === "string"
      ? club.numeral
      : "") || person.numeral;
  const together = person.nextTogether;
  const first = person.name.split(" ")[0];
  const blocked = useBlocked(
    guild,
    person.personId,
    !person.canMessage && person.personId !== mine?.personId,
  );
  /* In place of the way to reach them, once they are blocked. */
  const block = blocked ? (
    <Blocked guild={guild} entry={blocked} />
  ) : person.canMessage && clubs[0] ? (
    <div className="stride-person__block">
      <BlockButton
        guild={guild}
        name={person.name}
        target={{
          source: "player",
          person: person.personId,
          team: clubs[0].id,
        }}
      />
    </div>
  ) : null;
  const sweater = useRef<HTMLDivElement>(null);
  useArrival(sweater, person.personId);
  return (
    <>
      <Styles href={styles} />
      <SeasonFrame
        of={person.personId}
        title={person.name}
        view="team"
        paint={line ? look.hero : "steel"}
        picked={club?.id}
        team={kit}
        line={
          (line || clubs.length > 1) && (
            <>
              {clubs.length > 1 ? (
                <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => setPicking(true)}
                >
                  {team ? club?.name : "All teams"}
                  <ChevronDown data-chevron aria-hidden />
                </button>
              ) : (
                <p>{mates.season}</p>
              )}
            </>
          )
        }
        action={
          (line || clubs.length > 1) && (
            <Link
              to={playerPaths.profile}
              search={clubSearch(guild, {
                view: "team",
                ...(club && { team: club.id }),
              })}
            >
              <Shirt aria-hidden />
              {mates.mates.length ? "Played this season" : "Team"}
            </Link>
          )
        }
        beside={
          line &&
          (together || games.length || block ? (
            <>
              {together && (
                <NextRow
                  name={togetherWords(together.game.kind)}
                  game={together.game}
                  answer={together.answer}
                  mine={false}
                  serverClock={person.serverClock}
                />
              )}
              <LastGames
                games={games}
                clubs={!team && clubs.length > 1 ? clubs : []}
              />
              {block}
            </>
          ) : undefined)
        }
      >
        {retry && (
          <FailedStrip retry={retry} words="Couldn’t load the latest." />
        )}
        {line ? (
          <div className="stride-season__card" ref={sweater}>
            <div className="stride-season__card-side" data-side>
              <Art
                key={person.personId}
                figure={figureOf(line, goalie)}
                person={{ name: person.name, numeral }}
                colors={look.light}
                named={
                  <h2 className="stride-season__card-named">
                    {person.name} <small>{positionWords(person)}</small>
                  </h2>
                }
              />
              <Foot look={look}>
                <Sums line={line} goalie={goalie} />
                {games.length ? (
                  <Scrub
                    key={`${person.personId}/${team}`}
                    games={games}
                    goalie={goalie}
                    played={line.games}
                  />
                ) : (
                  <ScrubWaits />
                )}
                <Crew
                  mates={mates}
                  current={person.personId}
                  search={clubSearch(guild, search)}
                />
              </Foot>
            </div>
          </div>
        ) : (
          <div className="stride-season__none">
            <Sweater number={numeral} name={first} colors={look.dark} />
            <Poster as="h2" lines={[person.name]} cap={0.16} />
            <div className="stride-season__stand">
              {together && (
                <NextRow
                  name={togetherWords(together.game.kind)}
                  game={together.game}
                  answer={together.answer}
                  mine={false}
                  serverClock={person.serverClock}
                />
              )}
              {block}
            </div>
          </div>
        )}
      </SeasonFrame>
      {picking && (
        <TeamPick
          person={person}
          team={team}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  );
}

function TeamPick({
  person,
  team,
  onClose,
}: {
  person: PlayerProfile;
  team?: string;
  onClose: () => void;
}) {
  const { data: mine } = usePlayerIdentity();
  const { goPerson } = usePersonPlace(person.personId);
  return (
    <PickTask
      teams={person.teams.map((club) => ({
        ...club,
        jerseyColors: mine?.teams.find(({ id }) => id === club.id)
          ?.jerseyColors,
        numeral: person.numeral,
      }))}
      team={team}
      onClose={onClose}
      onPick={(picked) => goPerson(picked.team)}
    />
  );
}

function usePersonPlace(personId: string) {
  const { guild, search, navigate } = useSeasonPlace();
  return {
    goPerson: (team?: string) =>
      void navigate({
        to: playerPaths.person,
        params: { personId },
        search: { ...search, guild, team },
        replace: true,
        resetScroll: false,
      }),
  };
}

function LastGames({
  games,
  clubs,
}: {
  games: SeasonGame[];
  /** Named on each game when they are over several teams. */
  clubs: { id: string; name: string }[];
}) {
  if (!games.length) return null;
  return (
    <Group name="Last games">
      <div className="stride-season__quiet">
        <RowList label="Last games" cells={{ lead: true, fact: true }}>
          {games.toReversed().map((game) => (
            <ListRow
              key={game.id}
              lead={<Crest team={game.opponent} size={32} decorative />}
              open={
                <GameDetailsLink origin="profile" gameId={game.id}>
                  {null}
                </GameDetailsLink>
              }
              name={game.opponent.name}
              meta={[
                dateShort(game.startsAt, game.zone),
                clubs.find(({ id }) => id === game.teamId)?.name,
              ]
                .filter(Boolean)
                .join(", ")}
              fact={lineWords(game)}
            />
          ))}
        </RowList>
      </div>
    </Group>
  );
}

/** The others of the team, one tap away. */
function Crew({
  mates: { mates },
  current,
  search,
}: {
  mates: Mates;
  current: string;
  search: ClubSearch;
}) {
  const row = useRef<HTMLUListElement>(null);
  // Only the row moves, never the page.
  // biome-ignore lint/correctness/useExhaustiveDependencies: another player or a longer row moves the middle.
  useLayoutEffect(() => {
    const on = row.current?.querySelector<HTMLElement>("[aria-current]");
    if (row.current && on)
      row.current.scrollLeft =
        on.offsetLeft - (row.current.clientWidth - on.offsetWidth) / 2;
  }, [current, mates.length]);
  const others = mates.filter(({ mine }) => !mine);
  if (others.length < 2) return null;
  return (
    <ul ref={row} className="stride-person__crew" aria-label="Teammates">
      {others.map((mate) => (
        <li key={mate.personId}>
          <Link
            to={playerPaths.person}
            params={{ personId: mate.personId }}
            search={search}
            replace
            resetScroll={false}
            aria-current={mate.personId === current ? "page" : undefined}
          >
            <Plate number={mate.numeral || null} size={36} />
            <span>{mate.name.split(" ")[0]}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Another player: their sweater comes up from the boards. */
function useArrival(card: RefObject<HTMLElement | null>, who: string) {
  const seen = useRef(who);
  useEffect(() => {
    if (seen.current === who) return;
    seen.current = who;
    const sweater = card.current?.querySelector<HTMLElement>(
      ".stride-season__card-sweater",
    );
    if (sweater)
      move(sweater, [{ translate: "0 0", opacity: 1 }], {
        from: { translate: "0 60px", opacity: 0 },
        ms: 440,
      });
  }, [card, who]);
}
