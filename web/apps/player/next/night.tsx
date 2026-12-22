import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CalendarDays, IceSkate, Package, Users } from "lucide-react";
import { useState } from "react";
import {
  Button,
  Choice,
  ConfirmDialog,
  Crest,
  Failure,
  Group,
  Iced,
  type IcedPlace,
  ListRow,
  Pending,
  Plate,
  RowList,
  Sheet,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import type { Paint } from "../../../../packages/ui/src/paint";
import { DUTY_NAMES, lateMinutesWords } from "../../../../src/copy";
import { moduleOn } from "../../../../src/core/module-registry";
import type { WhosIn } from "../../../../src/team/whos-in";
import { rinkPositionForSlot } from "../../../brand";
import { playerPaths } from "../../../routes";
import { useLayer } from "../../../shell/layers";
import { Touches } from "../../../shell/side";
import { useWorkspace } from "../../../workspace";
import { PlayerCoach } from "../../hone/entry";
import {
  gameQuery,
  type Hero,
  type PlayerGameRow,
  type TeamEvent,
} from "../api";
import { usePlayerIdentity } from "../app";
import { GameDetailsLink } from "../game-link";
import type { Ahead, GameJob } from "../jobs";
import {
  ANSWER_WORDS,
  clock,
  dateShort,
  finalScore,
  myLineWords,
  opponentTeam,
  ownTeam,
  playerSearch,
  useEventAnswerer,
  useWrite,
} from "../shared";
import { useHome } from "./context";
import { MyCrease } from "./crease";
import { dutySign } from "./game";
import { Gate } from "./gate";
import { News } from "./news";
import { crestOf, kitOf, numberOf } from "./parts";
import { dayWord, isPractice, nameOf, opponentOf } from "./words";

/** A sign, a name and the way on, or a time. */
export const ROW = { lead: true, last: true };
export const TIMED = { lead: true, fact: true };

/** Everything the open game touches: my line, the news, the night, the bench, the duties, what
 * comes after. */
export function NightPane({ job }: { job: GameJob }) {
  const { now, ahead } = useHome();
  const { game, hero } = job;
  const day = dayWord(game.startsAt, now, game.timeZone);
  const out = game.mine?.status === "out";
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
      {hero && <News hero={hero} />}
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
      <Duties game={game} started={job.kind === "live"} />
      {hero?.events && <After events={hero.events} />}
      <ComingUp rows={ahead} />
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
        line={line}
        colors={kitOf(game, me)}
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
  const search = playerSearch(scope.guild);
  const phone = !!data.hero && !!tripOf(data.hero.game);
  return (
    <>
      {phone && (
        <ListRow
          lead={<Package aria-hidden />}
          name="Pack my bag"
          open={
            <Link
              to={playerPaths.schedule}
              search={(now) => ({ ...search(now), kit: "bag" })}
            />
          }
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
        <div className="stride-next__ticks" aria-hidden="true">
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
    <Sheet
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
                      lead={
                        <Plate
                          number={row.numeral}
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
                          search={playerSearch(guild)}
                        />
                      }
                    />
                  ))}
                </RowList>
              </Group>
            ),
        )
      )}
    </Sheet>
  );
}

const dutyName = (duty: string) =>
  (DUTY_NAMES as Record<string, string>)[duty] ?? duty;

export function Duties({
  game,
  started,
}: {
  game: PlayerGameRow;
  started: boolean;
}) {
  const { busy, write } = useWrite();
  const [passing, setPassing] = useState<string | null>(null);
  const { duties, dutyCount } = game;
  if (game.guest || !(duties.length || dutyCount?.total)) return null;
  return (
    <Group
      name="Duties"
      fact={
        dutyCount?.total
          ? `${dutyCount.covered} of ${dutyCount.total} covered`
          : undefined
      }
    >
      <RowList label="Duties" cells={{ lead: true, action: true }}>
        {duties.map((duty) => (
          <ListRow
            key={duty}
            lead={dutySign(duty)}
            name={`${dutyName(duty)}, you`}
            action={
              !started && (
                <Button
                  aria-label={`Can’t do it, ${dutyName(duty)}`}
                  disabled={busy !== null}
                  onClick={() => setPassing(duty)}
                >
                  Can’t do it
                </Button>
              )
            }
          />
        ))}
      </RowList>
      {passing && (
        <ConfirmDialog
          title={`Can’t do ${dutyName(passing).toLowerCase()}?`}
          confirm="Can’t do it"
          cancel="I’ve got it"
          onClose={() => setPassing(null)}
          onConfirm={async () => {
            const duty = passing;
            setPassing(null);
            const outcome = await write(duty, "cant-do-it", {
              gameId: game.id,
              duty,
            });
            if (outcome.ok) outcome.notify(`${dutyName(duty)} passed.`);
          }}
        />
      )}
    </Group>
  );
}

function After({ events }: { events: TeamEvent[] }) {
  return (
    events.length > 0 && (
      <Group name="After">
        {events.map((event) => (
          <AfterEvent key={event.id} event={event} />
        ))}
      </Group>
    )
  );
}
function AfterEvent({ event }: { event: TeamEvent }) {
  const { data, now } = useHome();
  const { value, busy, answer } = useEventAnswerer(event);
  const zone = event.timeZone ?? data.timeZone;
  return (
    <div className="stride-next__after">
      <RowList label={event.title} cells={TIMED}>
        <ListRow
          lead={<CalendarDays aria-hidden />}
          name={event.title}
          meta={event.place || undefined}
          badge={event.cancelled ? "Cancelled" : undefined}
          fact={clock(event.startsAt, zone)}
        />
      </RowList>
      {event.canAnswer && !event.cancelled && event.endsAt > now && (
        <Choice
          answer
          label={`Your answer for ${event.title}`}
          options={(["in", "maybe", "out"] as const).map((status) => ({
            value: status,
            label: ANSWER_WORDS[status],
          }))}
          value={value}
          pending={busy ? value : null}
          onChange={(status) => void answer(status)}
        />
      )}
    </div>
  );
}

/** What is ahead and asks for nothing now. */
export function ComingUp({ rows }: { rows: Ahead[] }) {
  const { data } = useHome();
  const { guild } = useWorkspace();
  if (!rows.length) return null;
  return (
    <Group
      name="Coming up"
      action={
        <Link
          className={buttonClass({ variant: "quiet" })}
          to={playerPaths.schedule}
          search={playerSearch(guild)}
        >
          Calendar
        </Link>
      }
    >
      <RowList label="Coming up" cells={TIMED}>
        {rows.slice(0, 5).map((row) => (
          <ListRow key={row.id} {...aheadRow(row, data.timeZone)} />
        ))}
      </RowList>
    </Group>
  );
}
function aheadRow(row: Ahead, timeZone: string) {
  if (row.kind === "game") {
    const { game } = row;
    const answer = game.mine && ANSWER_WORDS[game.mine.status];
    return {
      lead: crestOf(game),
      name: nameOf(game),
      meta: [dateShort(game.startsAt, game.timeZone), answer]
        .filter(Boolean)
        .join(", "),
      fact: clock(game.startsAt, game.timeZone),
      open: (
        <GameDetailsLink origin="home" gameId={game.id}>
          {null}
        </GameDetailsLink>
      ),
    };
  }
  if (row.kind === "ice") {
    const { session } = row;
    return {
      lead: <IceSkate aria-hidden />,
      name: session.kindName,
      meta: [dateShort(row.startsAt, timeZone), session.rinkName].join(", "),
      fact: clock(row.startsAt, timeZone),
    };
  }
  const zone = row.event.timeZone ?? timeZone;
  return {
    lead: <CalendarDays aria-hidden />,
    name: row.event.title,
    meta: [
      dateShort(row.startsAt, zone),
      row.event.cancelled
        ? "Cancelled"
        : row.event.myAnswer && ANSWER_WORDS[row.event.myAnswer],
    ]
      .filter(Boolean)
      .join(", "),
    fact: clock(row.startsAt, zone),
  };
}

export function LastGame() {
  const { data } = useHome();
  const row = data.lastGame;
  if (!row) return null;
  const words = myLineWords(row.myLine);
  return (
    <Group
      name={isPractice(row) ? "Last practice" : "Last game"}
      fact={dateShort(row.startsAt, row.timeZone)}
    >
      <RowList
        label={isPractice(row) ? "Last practice" : "Last game"}
        cells={{ ...TIMED, last: true }}
      >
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
    </Group>
  );
}
