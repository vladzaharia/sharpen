import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CalendarX, IceSkate, Package, Ticket, Users } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import {
  Crest,
  Failure,
  Group,
  Iced,
  type IcedPlace,
  ListRow,
  Pending,
  Plate,
  RowList,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import type { Paint } from "../../../../packages/ui/src/paint";
import { sweaterNameAmong } from "../../../../packages/ui/src/sweater-name";
import { lateMinutesWords, UPCOMING } from "../../../../src/copy";
import { moduleOn } from "../../../../src/core/module-registry";
import type { WhosIn } from "../../../../src/team/whos-in";
import { rinkPositionForSlot } from "../../../brand";
import type { Search } from "../../../router";
import { playerPaths } from "../../../routes";
import { SideLink } from "../../../shell/area";
import { useLayer } from "../../../shell/layers";
import { Task, Touches } from "../../../shell/side";
import { useWorkspace } from "../../../workspace";
import { calendarDay } from "../../calendar/dates";
import { eventLook } from "../../calendar/event-sheet";
import { iceLook } from "../../calendar/ice-day";
import type { DayLook } from "../../calendar/model";
import { waitsOf } from "../../calendar/waits";
import { PlayerCoach } from "../../hone/entry";
import { AfterEvent } from "../after";
import { AheadList, AheadRow, type AheadRowProps } from "../ahead-row";
import {
  gameQuery,
  type Hero,
  type PlayerGameRow,
  type TeamEvent,
} from "../api";
import { usePlayerIdentity } from "../app";
import { gameLook } from "../calendar-look";
import { Duties } from "../duties";
import { GameDetailsLink } from "../game-link";
import type { Ahead, GameJob } from "../jobs";
import { ROW, TIMED } from "../rows";
import {
  ANSWER_WORDS,
  clock,
  clothOf,
  clubSearch,
  dateShort,
  finalScore,
  myLineWords,
  opponentTeam,
  ownTeam,
  standingWords,
} from "../shared";
import { useHome } from "./context";
import { MyCrease } from "./crease";
import { Gate } from "./gate";
import { IceNear } from "./ice-near";
import { News, useHomeNews } from "./news";
import { crestOf, numberOf } from "./parts";
import { dayWord, isPractice, nameOf, opponentOf } from "./words";

/** Everything the open game touches: my line, the news, the night, the bench, the duties, what
 * comes after. */
export function NightPane({ job }: { job: GameJob }) {
  const { now, ahead } = useHome();
  const { game, hero } = job;
  const day = dayWord(game.startsAt, now, game.timeZone);
  const out = game.mine?.status === "out";
  const said = useHomeNews(hero);
  const paint: Paint = out
    ? "steel"
    : hero?.stage === "day" || hero?.stage === "started"
      ? "accent"
      : "snow";
  return (
    <Touches
      of={job.id}
      title={isPractice(game) ? `${day}, practice` : day}
      paint={paint}
      fact={clock(game.startsAt, game.timeZone)}
      news={said.unread.length > 0}
      tour="player-game-details"
    >
      {hero?.lineup?.label.startsWith("G") && !out ? (
        <div className="stride-next__ice">
          <MyCrease job={job} />
        </div>
      ) : game.waitlist && !out ? (
        <div className="stride-next__ice">
          <Gate game={game} place={game.waitlist.place} />
        </div>
      ) : (
        hero && <MyLine hero={hero} />
      )}
      {hero && <News hero={hero} {...said} />}
      {!game.guest && <PlayerCoach row={game} />}
      {!out && <Times game={game} />}
      <Group name={isPractice(game) ? "Practice" : "The game"}>
        <RowList label="The game" cells={ROW}>
          <ListRow
            lead={crestOf(game)}
            name={isPractice(game) ? "Practice details" : "Game details"}
            open={
              <GameDetailsLink guide origin="home" gameId={game.id}>
                {null}
              </GameDetailsLink>
            }
          />
          <Ways />
        </RowList>
      </Group>
      <Who hero={hero} game={game} />
      {!game.guest && (
        <Duties
          gameId={game.id}
          count={game.dutyCount}
          rows={game.duties.map((duty) => ({
            duty,
            mine: true,
            mayPass: job.kind !== "live",
          }))}
        />
      )}
      {hero?.events && <After events={hero.events} />}
      <ComingUp rows={ahead} />
      <IceNear />
      <LastGame />
    </Touches>
  );
}

/** Where I stand. Only a published lineup is drawn. */
export function MyLine({ hero }: { hero: Hero }) {
  const { me } = useHome();
  const { lineup, game } = hero;
  if (!lineup) return null;
  const number = numberOf(game, me);
  const line: IcedPlace[] = [
    ...(lineup.slot
      ? [
          {
            slot: lineup.slot,
            // Out: the place is open until someone takes it.
            name: game.mine?.status === "out" ? null : (me?.name ?? "You"),
            numeral: number ?? "",
            me: true,
          },
        ]
      : []),
    ...lineup.mates,
  ].flatMap(({ slot, name, numeral, ...more }) => {
    const position = slot && rinkPositionForSlot(slot);
    return position
      ? [{ position, name, number: numeral || null, me: "me" in more }]
      : [];
  });
  if (lineup.goalie && !line.some(({ position }) => position === "G"))
    line.push({
      position: "G",
      name: lineup.goalie.name,
      number: lineup.goalie.numeral || null,
    });
  if (!line.length) return null;
  const names = line.map(({ name }) => name ?? "");
  const [, kind, place] = /^([LDG])(\d+)$/.exec(lineup.label) ?? [];
  return (
    <div className="stride-next__ice">
      <Iced
        under
        name={
          kind === "L"
            ? `Line ${place}`
            : kind === "D"
              ? `Pair ${place}`
              : undefined
        }
        line={line.map((place) => ({
          ...place,
          name: place.name && sweaterNameAmong(place.name, names),
        }))}
        colors={clothOf(game.teamColor)}
        label={game.spot ?? "Your line"}
      />
    </div>
  );
}

function Times({ game }: { game: PlayerGameRow }) {
  const { tripOf } = useHome();
  const trip = tripOf(game);
  if (!trip) return null;
  const times: [string, number | undefined][] = [
    ["Leave", trip.leave],
    ["Arrive", trip.arrive],
    ["Dressed", trip.dress],
    ["Home", trip.back],
  ];
  return (
    <Group name="Your night">
      <dl className="stride-next__times">
        {times.map(
          ([word, at]) =>
            at && (
              <div key={word}>
                <dt>{word}</dt>
                <dd>{clock(at, game.timeZone).replace(/\s?[AP]M$/u, "")}</dd>
              </div>
            ),
        )}
      </dl>
    </Group>
  );
}

/** My things for the night: the bag on the phone, my skates where there is sharpening. */
function Ways() {
  const { tripOf, data } = useHome();
  const scope = useWorkspace();
  const search = clubSearch(scope.guild);
  const phone = !!data.hero && !!tripOf(data.hero.game);
  return (
    <>
      {phone && (
        <ListRow
          lead={<Package aria-hidden />}
          name="Pack my bag"
          open={<SideLink side="kit/bag" />}
        />
      )}
      {moduleOn(scope, "sharpening") && (
        <ListRow
          lead={<IceSkate aria-hidden />}
          name="My skates"
          open={<Link to={playerPaths.sharpening} search={search} />}
        />
      )}
    </>
  );
}

function Who({ hero, game }: { hero?: Hero; game: PlayerGameRow }) {
  const list = useLayer("replies");
  const counts = hero?.counts;
  if (!counts || game.guest) return null;
  const { in: here, max } = counts.skaters;
  return (
    <Group name="Who’s in" fact={max ? `${here} of ${max}` : `${here}`}>
      {max && (
        <div className="stride-after__ticks" aria-hidden="true">
          {Array.from({ length: max }, (_, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a place in a row of ticks
            <i key={index} data-on={index < here || undefined} />
          ))}
        </div>
      )}
      <RowList label="Who’s in" cells={ROW}>
        <ListRow
          data-tour="player-game-replies"
          lead={<Users aria-hidden />}
          name="All replies"
          open={<button type="button" onClick={list.show} />}
        />
      </RowList>
      {list.open && <Replies game={game} onClose={list.close} />}
    </Group>
  );
}

type Key = WhosIn["groups"][number]["key"];
/** Who has not said stands first: that is what a reader looks for. */
const GROUPS: [string, Key[]][] = [
  ["No reply", ["none"]],
  ["Maybe", ["maybe"]],
  ["Waitlist", ["waitlist", "goalieWaitlist"]],
  ["Out", ["out"]],
];
const elsewhere = new Set(GROUPS.flatMap(([, keys]) => keys));
/** Every other group of the read is in. */
export const inGroups = ({ groups }: WhosIn) =>
  groups.filter(({ key }) => !elsewhere.has(key));
const groupsOf = (who: WhosIn) =>
  [
    ...GROUPS.map(
      ([name, keys]) =>
        [name, who.groups.filter(({ key }) => keys.includes(key))] as const,
    ),
    ["In", inGroups(who)] as const,
  ].map(([name, some]) => ({ name, rows: some.flatMap(({ rows }) => rows) }));
export function Replies({
  game,
  onClose,
}: {
  game: PlayerGameRow;
  onClose(): void;
}) {
  const { guild } = useWorkspace();
  const read = useQuery(gameQuery(guild, game.id));
  const { data: me } = usePlayerIdentity();
  const who = read.data?.whoIsIn;
  return (
    <Task
      title="Who’s in"
      paint="accent"
      fact={who && `${who.header.skaters.in + who.header.goalies} in`}
      onClose={onClose}
    >
      {read.isError && !who ? (
        <Failure error={read.error} retry={() => void read.refetch()} />
      ) : !who ? (
        <Pending />
      ) : (
        groupsOf(who).map(
          ({ name, rows }) =>
            rows.length > 0 && (
              <Group key={name} name={name} fact={rows.length}>
                <RowList label={name} cells={ROW}>
                  {rows.map((row) => (
                    <ListRow
                      key={row.personId}
                      item={row.personId}
                      lead={
                        <Plate
                          number={row.numeral}
                          name={row.name}
                          me={row.personId === me?.personId}
                          state={row.late ? "late" : undefined}
                        />
                      }
                      name={row.personId === me?.personId ? "You" : row.name}
                      meta={
                        row.late
                          ? row.lateMinutes
                            ? lateMinutesWords(row.lateMinutes)
                            : "Running late"
                          : undefined
                      }
                      open={
                        <Link
                          to={playerPaths.person}
                          params={{ personId: row.personId }}
                          search={clubSearch(guild)}
                        />
                      }
                    />
                  ))}
                </RowList>
              </Group>
            ),
        )
      )}
    </Task>
  );
}

function After({ events }: { events: TeamEvent[] }) {
  const { data, now } = useHome();
  return (
    events.length > 0 && (
      <Group name="After">
        {events.map((event) => (
          <AfterEvent
            key={event.id}
            event={event}
            zone={data.timeZone}
            now={now}
          />
        ))}
      </Group>
    )
  );
}
/** What is ahead and asks for nothing now. */
export function ComingUp({ rows }: { rows: Ahead[] }) {
  const { data, now } = useHome();
  const { guild } = useWorkspace();
  if (!rows.length) return null;
  /** The calendar on that day, with this plan's sheet open. */
  const onCalendar = (startsAt: number, zone: string, open: Search) => (
    <Link
      to={playerPaths.schedule}
      search={clubSearch(guild, {
        ...open,
        day: calendarDay(startsAt, zone),
      })}
    />
  );
  return (
    <Group
      name={UPCOMING}
      action={
        <Link
          className={buttonClass({ variant: "quiet" })}
          to={playerPaths.schedule}
          search={clubSearch(guild)}
        >
          Calendar
        </Link>
      }
    >
      <AheadList label={UPCOMING}>
        {rows.slice(0, 5).map((row) => (
          <AheadRow
            key={row.id}
            now={now}
            {...aheadRow(row, data.timeZone, now, onCalendar)}
          />
        ))}
      </AheadList>
    </Group>
  );
}
/** A line of Coming up. */
export function aheadRow(
  row: Ahead,
  timeZone: string,
  now: number,
  onCalendar: (
    startsAt: number,
    zone: string,
    open: Search,
  ) => ReactElement<{ children?: ReactNode }>,
): AheadRowProps {
  /** The calendar's own word for what still waits, and its bar. */
  const waiting = (look: DayLook) => {
    const bar = waitsOf(look);
    return {
      bar,
      word: bar && look.states?.find(({ waits }) => waits)?.text,
    };
  };
  if (row.kind === "game") {
    const { game } = row;
    const look = gameLook(game, now);
    const { word, bar } = waiting(look);
    return {
      item: game.id,
      bar,
      startsAt: game.startsAt,
      timeZone: game.timeZone,
      title: isPractice(game) ? nameOf(game) : `vs ${opponentOf(game)}`,
      marker: isPractice(game) ? null : opponentTeam(game),
      place: look.place,
      line: word ?? look.off ?? standingWords(game),
      open: (
        <GameDetailsLink origin="home" gameId={game.id}>
          {null}
        </GameDetailsLink>
      ),
    };
  }
  if (row.kind === "ice") {
    const { session } = row;
    const look = iceLook(session, now, timeZone);
    const { word, bar } = waiting(look);
    return {
      item: session.key,
      bar,
      startsAt: row.startsAt,
      timeZone,
      title: (
        <>
          {look.sign}
          {session.kindName}
        </>
      ),
      place: session.rinkName,
      line: word,
      open: onCalendar(row.startsAt, timeZone, { iceTime: session.key }),
    };
  }
  const zone = row.event.timeZone ?? timeZone;
  const look = eventLook(row.event, now);
  const { word, bar } = waiting(look);
  return {
    item: row.event.id,
    bar,
    startsAt: row.startsAt,
    timeZone: zone,
    title: (
      <>
        {row.event.cancelled ? (
          <CalendarX aria-hidden />
        ) : (
          <Ticket aria-hidden />
        )}
        {row.event.title}
      </>
    ),
    place: look.place,
    line: row.event.cancelled
      ? "Cancelled"
      : (word ?? (row.event.myAnswer && ANSWER_WORDS[row.event.myAnswer])),
    open: onCalendar(row.startsAt, zone, { replyEvent: row.event.id }),
  };
}

type Last = NonNullable<ReturnType<typeof useHome>["data"]["lastGame"]>;
const lastWord = (row: Last) =>
  isPractice(row) ? "Last practice" : "Last game";

export function LastGame() {
  const { lastGame } = useHome().data;
  return (
    lastGame && (
      <Group
        name={lastWord(lastGame)}
        fact={dateShort(lastGame.startsAt, lastGame.timeZone)}
      >
        <LastRow row={lastGame} />
      </Group>
    )
  );
}

function LastRow({ row }: { row: Last }) {
  const words = myLineWords(row.myLine);
  return (
    <RowList label={lastWord(row)} cells={{ ...TIMED, last: true }}>
      <ListRow
        lead={
          <Crest
            team={isPractice(row) ? ownTeam(row) : opponentTeam(row)}
            size={32}
            decorative
          />
        }
        name={isPractice(row) ? row.teamName : opponentOf(row)}
        meta={words ?? undefined}
        fact={isPractice(row) ? undefined : finalScore(row)}
        open={
          <GameDetailsLink origin="home" gameId={row.id}>
            {null}
          </GameDetailsLink>
        }
      />
    </RowList>
  );
}
