import { Link, useSearch } from "@tanstack/react-router";
import {
  Ban,
  CalendarDays,
  ListOrdered,
  MessageSquare,
  PartyPopper,
  Plus,
  Undo2,
  Users,
} from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  Action,
  Actions,
  AddButton,
  Crest,
  Facts,
  Failure,
  Foot,
  Group,
  ListRow,
  Plate,
  Poster,
  RowList,
  Sweater,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { type Paint, paintProps } from "../../../../packages/ui/src/paint";
import {
  DUTIES_HEADING,
  DUTY_OPEN,
  DUTY_SAVING,
  DUTY_SKIPPED,
  dutyFewest,
  dutyTold,
} from "../../../../src/copy";
import { gameDay, monthDay, shortDay } from "../../../../src/core/game-clock";
import { ApiError } from "../../../client";
import { dutySign } from "../../../duty-sign";
import { useSessionClock } from "../../../session-clock";
import { useFrame } from "../../../shell/frame";
import { Place } from "../../../shell/place";
import { Touches } from "../../../shell/side";
import { Styles } from "../../../shell/styles";
import { Button, InFlight } from "../../../ui";
import { usePageDetail } from "../../../use-page-search";
import { scopedSearch } from "../../../workspace";
import { Meanwhile, OneBlock } from "../bench";
import { type Home, useGameRead, useHome } from "../data";
import { gameLine, TheirCrest, theirCrest } from "../day/parts";
import {
  against,
  dayWord,
  firstName,
  isPractice,
  markLetter,
  teamPaint,
  titleOf,
} from "../day/words";
import {
  dutyName,
  dutyWord,
  GiveDuty,
  heldWords,
  useDuties,
  useGiving,
} from "../duties";
import { AddGameSheet } from "../game-actions";
import { useOnline, type ViewProps } from "../gameday";
import type { DayGame } from "../jobs";
import roll from "../roll.css?url";
import styles from "./duties.css?url";
import { fieldPaint, TeamField } from "./team-field";

export const title = DUTIES_HEADING;

type Match = DayGame | Home["upcoming"][number];
type Season = NonNullable<ReturnType<typeof useDuties>["read"]["data"]>;
const NOBODY: never[] = [];
/** So many games that were played are shown at first. */
const SHOWN = 4;
const PLAIN = { name: DUTIES_HEADING };
/** The line gets the game's name, so nothing is read in it before that is known. */
const UNNAMED = {
  name: <span className="rally-duties__unnamed">{DUTIES_HEADING}</span>,
};

/** The day as a button says it: "Tonight", "Wed 23". */
const buttonDay = (at: number, now: number, zone: string) => {
  const word = dayWord(at, now, zone);
  return /^To/.test(word) ? word : shortDay(at, zone);
};

/** A game's duties with the numbers of the people who may have them: today's come with Home. */
function useGameDuties(guild: string, home: Home, game: Match) {
  const today = home.today?.id === game.id ? home.today : undefined;
  const read = useGameRead(guild, today ? undefined : game.id);
  const people = today?.people ?? read.data?.people ?? NOBODY;
  const all = useDuties({
    guild,
    team: home.team.id,
    gameId: game.id,
    people,
  });
  return { all, people };
}

/** What each game needs brought and done, and who has it. */
export default function Duties({ team, guild }: ViewProps) {
  const home = useHome(guild, team.id);
  const { data } = home;
  const now = useSessionClock([], data?.timeZone, data?.serverClock, true);
  const [picked, setPicked] = useState<string>();
  const giving = usePageDetail("detail");
  if (!data) {
    const failed = !!home.error || home.isPaused;
    return (
      <Page paint="steel" opened={failed ? PLAIN : UNNAMED} waiting={!failed}>
        <Blank failed={failed} retry={() => void home.refetch()} />
      </Page>
    );
  }
  const games: Match[] = [
    ...(data.today && data.today.status === "scheduled"
      ? [data.today as unknown as DayGame]
      : []),
    ...data.upcoming.slice(0, 1),
  ];
  const game =
    games.find(({ id }) => id === picked) ??
    games.find(({ startsAt }) => startsAt > now) ??
    games[0];
  if (!game) return <Nothing team={team} guild={guild} />;
  return (
    <Band
      key={game.id}
      side={team}
      home={data}
      guild={guild}
      game={game}
      games={games}
      now={now}
      duty={giving.value ?? null}
      give={(id, duty) => {
        setPicked(id);
        giving.open(duty);
      }}
      close={giving.close}
      show={setPicked}
    />
  );
}

/** The page is one field from edge to edge; what follows it stands on the ground. */
function Page({
  paint,
  opened = PLAIN,
  waiting,
  below,
  children,
}: {
  paint: Paint;
  opened?: Parameters<typeof OneBlock>[0]["opened"];
  /** The field takes its own paint once the duties are known. */
  waiting?: boolean;
  below?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="rally-duties" aria-busy={waiting || undefined}>
      <Styles href={roll} />
      <Styles href={styles} />
      <Place id="duties" title={DUTIES_HEADING} paint={paint} bare>
        <div className="shell-next__jobs">
          <OneBlock
            id="duties"
            heading={DUTIES_HEADING}
            paint={paint}
            opened={opened}
          >
            {children}
          </OneBlock>
        </div>
        {below}
      </Place>
    </div>
  );
}

/** While the read is out, or when it failed: the slats without a name on them. */
function Blank({
  count = 4,
  failed,
  words = "Couldn’t load duties",
  retry,
}: {
  count?: number;
  failed: boolean;
  words?: string;
  retry?: () => void;
}) {
  return (
    <>
      {failed ? (
        <Failure error={words} retry={retry} />
      ) : (
        <span className="sr-only" role="status">
          Loading
        </span>
      )}
      <span className="rally-duties__bar" aria-hidden />
      <span className="rally-duties__bar" aria-hidden />
      <div className="rally-duties__crates" aria-hidden>
        {Array.from({ length: count }, (_, at) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: identical placeholders
          <span className="rally-duties__crate" data-state="blank" key={at}>
            <i />
          </span>
        ))}
      </div>
    </>
  );
}

const TEAM_PAGES = [
  { view: "events", name: "Team events", Sign: PartyPopper },
  { view: "discipline", name: "Suspensions", Sign: Ban },
] as const;

/** Beside a page without duties: what else there is of the team. */
function TeamSide({ team, guild }: { team: string; guild: string }) {
  const search = useSearch({ strict: false });
  if (useFrame().pane === null) return null;
  return (
    <Touches of="duties team" title="Team" paint="black">
      <Group name="Team">
        <RowList label="Team" cells={{ lead: true, last: true }}>
          {TEAM_PAGES.map(({ view, name, Sign }) => (
            <ListRow
              key={view}
              item={view}
              lead={<Sign aria-hidden />}
              name={name}
              open={
                <Link
                  to="/apps/gameday/team/$view"
                  params={{ view }}
                  search={scopedSearch(search, guild, { team })}
                >
                  {null}
                </Link>
              }
            />
          ))}
        </RowList>
      </Group>
    </Touches>
  );
}

/** A page without a duty to give: a game to add, or the way back to the one there is. */
function Nothing({
  given,
  team,
  guild,
}: {
  /** There is a game, and nothing to do for it. */
  given?: boolean;
} & Pick<ViewProps, "team" | "guild">) {
  const online = useOnline();
  const [adding, setAdding] = useState(false);
  return (
    <div className="rally-duties">
      <Place id="duties" title={DUTIES_HEADING} paint={fieldPaint(team)} bare>
        <TeamField
          page
          team={team}
          line={given ? "No duties" : "No duties yet"}
          art="crate"
        >
          {given ? (
            <GameDay team={team.id} guild={guild} />
          ) : (
            <AddButton
              variant="primary"
              size="big"
              wide
              disabled={!online}
              onClick={() => setAdding(true)}
            >
              Add game
            </AddButton>
          )}
        </TeamField>
        <TeamSide team={team.id} guild={guild} />
      </Place>
      {adding && (
        <AddGameSheet
          guild={guild}
          teamId={team.id}
          stay
          onClose={() => setAdding(false)}
        />
      )}
    </div>
  );
}

const GameDay = ({ team, guild }: { team: string; guild: string }) => {
  const search = useSearch({ strict: false });
  return (
    <Link
      className={buttonClass({ variant: "primary", size: "big", wide: true })}
      to="/apps/gameday"
      search={scopedSearch(search, guild, { team })}
    >
      Next
    </Link>
  );
};

function Band({
  side,
  home,
  guild,
  game,
  games,
  now,
  duty,
  give,
  close,
  show,
}: {
  side: ViewProps["team"];
  home: Home;
  guild: string;
  game: Match;
  games: Match[];
  now: number;
  duty: string | null;
  give: (game: string, duty: string) => void;
  close: () => void;
  show: (game: string) => void;
}) {
  const search = useSearch({ strict: false });
  const { all, people } = useGameDuties(guild, home, game);
  const beside = useFrame().pane !== null;
  const [first, setFirst] = useState<string>();
  const [fresh, setFresh] = useState<string>();
  const choose = useGiving(all, (which, holder) =>
    setFirst(`${heldWords(which, holder)} already`),
  );
  const zone = home.timeZone;
  const { read, duties, eligible, nameOf } = all;
  const day = buttonDay(game.startsAt, now, zone);
  const line = gameLine(game, home, {
    sign: <TheirCrest game={game} />,
    name: isPractice(game) ? titleOf(game) : `vs ${against(game)}`,
    fact: gameDay(game.startsAt, now, zone),
  });
  const other = games.find(({ id }) => id !== game.id);
  const turn = other && {
    tonight: other.startsAt < game.startsAt,
    word: buttonDay(other.startsAt, now, zone),
    go: () => show(other.id),
  };
  if (!duties) {
    const barred = read.error instanceof ApiError && read.error.status === 403;
    const failed = !!read.error || read.isPaused;
    return (
      <Page paint="steel" opened={line} waiting={!failed}>
        <Blank
          count={game.standing.duties || 4}
          failed={failed}
          words={barred ? read.error?.message : undefined}
          retry={barred ? undefined : () => void read.refetch()}
        />
      </Page>
    );
  }
  if (!duties.length) return <Nothing given team={side} guild={guild} />;

  const open = duties.filter((row) => !row.holder && !row.skipped);
  const waiting = duties.some((row) => row.pending);
  const before = game.startsAt > now;
  const may = before && duties.some((row) => row.mayEdit);
  const none = before && eligible.length === 0;
  // Nobody has answered yet: anyone may have it, and the server names no turn.
  const early = !none && eligible.every((seat) => seat.in === false);
  const next = open.find((row) => row.mayEdit);
  // Always one short line, so the main button does not move when a duty is given.
  const lines = none
    ? ["Nobody", "in yet"]
    : open.length
      ? [`${open.length} open`]
      : ["All set"];
  const chosen = may && duties.find((row) => row.duty === duty && row.mayEdit);
  const { turns = NOBODY, season = NOBODY } = read.data ?? {};
  const had = (id: string) =>
    turns.find(({ personId }) => personId === id)?.turns ?? 0;
  const free = eligible.filter(
    ({ personId }) => !duties.some((row) => row.holder === personId),
  );
  // Who had the fewest turns comes first; among equals, whom the server names.
  const up =
    next && !early
      ? free.toSorted(
          (a, b) =>
            had(a.personId) - had(b.personId) ||
            Number(b.personId === next.next) - Number(a.personId === next.next),
        )[0]
      : undefined;
  // Said only of somebody who is alone with the fewest.
  const fewest =
    !!up &&
    free.every(
      ({ personId }) =>
        personId === up.personId || had(personId) > had(up.personId),
    );
  const listed = games.length > 1 || season.length > 0;
  const team = <Turns turns={turns} people={people} />;
  const sent: typeof choose = async (row, to) => {
    const words = await choose(row, to);
    if (!words) setFresh(to ? row.duty : undefined);
    return words;
  };
  return (
    <>
      <Page
        paint={none || open.length ? "accent" : "snow"}
        opened={line}
        below={
          (listed || !beside) && (
            <div className="rally-duties__below">
              {listed && (
                <SeasonTable
                  home={home}
                  guild={guild}
                  games={games}
                  season={season}
                  on={game.id}
                  now={now}
                  columns={duties.map((row) => row.duty)}
                  give={give}
                  show={show}
                />
              )}
              {!beside && team}
            </div>
          )
        }
      >
        {first && (
          <Meanwhile
            answers={[{ label: "OK", onClick: () => setFirst(undefined) }]}
          >
            {first}
          </Meanwhile>
        )}
        <div
          className="rally-duties__say"
          data-rose={(!open.length && fresh) || undefined}
        >
          <Poster lines={lines} />
        </div>
        <div className="rally-duties__crates">
          {duties.map((row) => {
            const name = dutyName(row.duty);
            const holder = row.holder ? nameOf(row.holder) : "";
            const person = people.find(({ id }) => id === row.holder);
            const says = row.pending
              ? DUTY_SAVING
              : holder || (row.skipped ? DUTY_SKIPPED : DUTY_OPEN);
            return (
              <button
                type="button"
                className="rally-duties__crate"
                key={row.duty}
                data-state={
                  row.pending
                    ? "asked"
                    : row.holder
                      ? "held"
                      : row.skipped
                        ? "none"
                        : "open"
                }
                data-fresh={fresh === row.duty || undefined}
                {...(!none && !open.length && row.holder && !row.pending
                  ? paintProps(teamPaint(home.team.color))
                  : {})}
                aria-label={`${dutyName(row.duty)}, ${says.toLowerCase() === says ? says : row.holder && !row.pending ? holder : says.toLowerCase()}`}
                disabled={none || !before || !row.mayEdit}
                onClick={() => give(game.id, row.duty)}
              >
                <i />
                {dutySign(row.duty)}
                {row.holder ? (
                  <Sweater
                    number={person?.number ?? ""}
                    name={holder}
                    colors={home.team.jerseyColors?.home ?? undefined}
                  />
                ) : (
                  <strong>{row.skipped ? DUTY_SKIPPED : DUTY_OPEN}</strong>
                )}
                <span>{name}</span>
              </button>
            );
          })}
        </div>
        {waiting && <InFlight>{DUTY_SAVING}</InFlight>}
        <Foot>
          {none ? (
            <Link
              className={buttonClass({
                variant: "primary",
                size: "big",
                wide: true,
              })}
              to="/apps/gameday/$gameId"
              params={{ gameId: game.id }}
              search={scopedSearch(search, guild, {
                team: home.team.id,
                tab: "lineup",
              })}
            >
              <Users aria-hidden /> Who’s in, {day.replace(/^To/, "to")}
            </Link>
          ) : may && next && up ? (
            <Button
              variant="primary"
              size="big"
              wide
              disabled={waiting}
              onClick={async () => {
                const words = await sent(next, up.personId);
                if (words) setFirst(words);
              }}
            >
              {dutyName(next.duty)} to {firstName(up.name)}
            </Button>
          ) : may && next ? (
            <Button
              variant="primary"
              size="big"
              wide
              aria-haspopup="dialog"
              onClick={() => give(game.id, next.duty)}
            >
              Give {dutyWord(next.duty)}
            </Button>
          ) : (
            turn && (
              <Button variant="primary" size="big" wide onClick={turn.go}>
                {turn.tonight ? turn.word : `Next, ${turn.word}`}
              </Button>
            )
          )}
          {((turn && (none || (may && next))) || (may && up && !none)) && (
            <Actions>
              {may && next && up && !none && (
                <Action
                  sign={<Users aria-hidden />}
                  aria-haspopup="dialog"
                  onClick={() => give(game.id, next.duty)}
                >
                  Someone else
                </Action>
              )}
              {turn && (
                <Action
                  sign={
                    turn.tonight ? (
                      <Undo2 aria-hidden />
                    ) : (
                      <CalendarDays aria-hidden />
                    )
                  }
                  onClick={turn.go}
                >
                  {turn.word}
                </Action>
              )}
            </Actions>
          )}
        </Foot>
        {may && up && !none && (fewest || up.told) && (
          <Facts
            items={[
              ...(fewest
                ? [{ icon: ListOrdered, text: dutyFewest(firstName(up.name)) }]
                : []),
              ...(up.told
                ? [{ icon: MessageSquare, text: dutyTold(firstName(up.name)) }]
                : []),
            ]}
          />
        )}
      </Page>
      {beside && (
        <Touches of={`duties ${game.id}`} title="Turns" paint="black">
          {team}
        </Touches>
      )}
      {chosen && (
        <GiveDuty
          key={chosen.duty}
          duty={chosen}
          day={day}
          zone={zone}
          all={all}
          people={people}
          choose={sent}
          onClose={close}
        />
      )}
    </>
  );
}

/** How many duties each player had this season, fewest first. */
function Turns({
  turns,
  people,
}: {
  turns: Season["turns"];
  people: { id: string; mark?: "captain" | "alternate" | null }[];
}) {
  if (!turns.length) return null;
  const most = Math.max(...turns.map((one) => one.turns));
  if (!most)
    return (
      <Group name="Turns">
        <p className="rally-duties__no-turns">No duties given this season</p>
      </Group>
    );
  return (
    <Group name="Turns" fact="fewest first">
      <RowList
        label="Turns"
        cells={{ lead: true, fact: true }}
        className="rally-duties__turns"
      >
        {[...turns]
          .sort((a, b) => a.turns - b.turns || a.name.localeCompare(b.name))
          .map((one) => (
            <ListRow
              key={one.personId}
              item={one.personId}
              lead={
                <Plate
                  name={one.name}
                  number={one.number}
                  letter={markLetter(
                    people.find(({ id }) => id === one.personId)?.mark,
                  )}
                />
              }
              name={one.name}
              fact={
                <span className="rally-duties__turns-count">
                  <span aria-hidden>
                    {Array.from({ length: most }, (_, at) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: identical marks
                      <i key={at} data-on={at < one.turns || undefined} />
                    ))}
                  </span>
                  <b>{one.turns}</b>
                </span>
              }
            />
          ))}
      </RowList>
    </Group>
  );
}

/** Every game of the season by duty: the next ones first, then those that were played. */
function SeasonTable({
  home,
  guild,
  games,
  season,
  on,
  now,
  columns,
  give,
  show,
}: {
  home: Home;
  guild: string;
  games: Match[];
  season: Season["season"];
  on: string;
  now: number;
  columns: string[];
  give: (game: string, duty: string) => void;
  show: (game: string) => void;
}) {
  const search = useSearch({ strict: false });
  const [every, setEvery] = useState(false);
  const more = useRef<HTMLTableRowElement>(null);
  // A game that was played without a duty tells nothing.
  const played = season.filter(
    ({ id, startsAt, held }) =>
      startsAt <= now &&
      !games.some((g) => g.id === id) &&
      columns.some((duty) => held[duty]),
  );
  const listed = every ? played : played.slice(0, SHOWN);
  return (
    <Group name="This season">
      <table className="rally-duties__table">
        <caption className="sr-only">Who had each duty</caption>
        <thead>
          <tr>
            <th scope="col">Game</th>
            {columns.map((duty) => (
              <th scope="col" key={duty}>
                {dutyName(duty)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[...games]
            .sort((a, b) => b.startsAt - a.startsAt)
            .map((one) => (
              <GameRow
                key={one.id}
                home={home}
                guild={guild}
                game={one}
                now={now}
                on={one.id === on}
                columns={columns}
                give={give}
                show={show}
              />
            ))}
          {listed.map((one, at) => {
            const day = monthDay(
              one.startsAt,
              Date.now() / 1000,
              home.timeZone,
            );
            return (
              <tr
                key={one.id}
                ref={at === SHOWN ? more : undefined}
                data-more={at >= SHOWN || undefined}
              >
                <th scope="row">
                  <Link
                    to="/apps/gameday/$gameId"
                    params={{ gameId: one.id }}
                    search={scopedSearch(search, guild, { team: home.team.id })}
                  >
                    {!isPractice(one) && (
                      <Crest team={theirCrest(one)} size={28} decorative />
                    )}
                    <span>
                      <b>{day}</b>
                      <span className="sr-only"> {titleOf(one)}</span>
                    </span>
                  </Link>
                </th>
                {columns.map((duty) => {
                  const had = one.held[duty];
                  return (
                    <td key={duty}>
                      {had && (
                        <span
                          role="img"
                          aria-label={`${day}, ${dutyName(duty)}, ${had.name}`}
                        >
                          <Plate
                            name={had.name}
                            number={had.number}
                            size={34}
                          />
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      {!every && played.length > SHOWN && (
        <Button
          wide
          className="rally-duties__all"
          onClick={() => {
            flushSync(() => setEvery(true));
            more.current?.querySelector("a")?.focus();
          }}
        >
          All {played.length + games.length} games
        </Button>
      )}
    </Group>
  );
}

/** One game across the duties. An open one is given from here too. */
function GameRow({
  home,
  guild,
  game,
  now,
  on,
  columns,
  give,
  show,
}: {
  home: Home;
  guild: string;
  game: Match;
  now: number;
  on: boolean;
  columns: string[];
  give: (game: string, duty: string) => void;
  show: (game: string) => void;
}) {
  const { all, people } = useGameDuties(guild, home, game);
  const day = buttonDay(game.startsAt, now, home.timeZone);
  return (
    <tr data-now={on || undefined}>
      <th scope="row">
        <button type="button" aria-pressed={on} onClick={() => show(game.id)}>
          {isPractice(game) ? null : (
            <Crest team={theirCrest(game)} size={28} decorative />
          )}
          <span>
            <b>{day}</b>
            <span className="sr-only"> {titleOf(game)}</span>
          </span>
        </button>
      </th>
      {columns.map((duty) => {
        const row = all.duties?.find((one) => one.duty === duty);
        if (!row) return <td key={duty} />;
        const holder = row.holder ? all.nameOf(row.holder) : "";
        const cell = row.holder ? (
          <Plate
            name={holder}
            number={people.find(({ id }) => id === row.holder)?.number}
            size={34}
          />
        ) : (
          <i>{!row.skipped && <Plus aria-hidden />}</i>
        );
        const says = `${day}, ${dutyName(duty)}, ${holder || (row.skipped ? DUTY_SKIPPED : DUTY_OPEN).toLowerCase()}`;
        return (
          <td key={duty}>
            {row.mayEdit && game.startsAt > now && all.eligible.length > 0 ? (
              <button
                type="button"
                aria-label={says}
                onClick={() => give(game.id, duty)}
              >
                {cell}
              </button>
            ) : (
              <span role="img" aria-label={says}>
                {cell}
              </span>
            )}
          </td>
        );
      })}
    </tr>
  );
}
