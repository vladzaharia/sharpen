import { Temporal } from "@js-temporal/polyfill";
import { Link, useSearch } from "@tanstack/react-router";
import {
  CalendarClock,
  CalendarX2,
  Clock3,
  MapPin,
  Pencil,
  TriangleAlert,
} from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Action,
  Actions,
  AddAction,
  AddButton,
  Badge,
  Band,
  Group,
  Poster,
  RowList,
  Sweater,
} from "../../../packages/ui/src";
import { intoView } from "../../../packages/ui/src/in-view";
import type { Paint } from "../../../packages/ui/src/paint";
import {
  EVENT_ADD,
  EVENT_CANCEL,
  EVENT_CANCELLED_BADGE,
  EVENT_EDIT,
  EVENT_TO_SEND,
  eventChangedKeep,
  NO_REPLY,
  TEAM_EVENTS,
} from "../../../src/copy";
import { clock, nightWord, weekdayOf } from "../../../src/core/game-clock";
import { Crest, clubCrest } from "../../brand";
import { RinkPlace } from "../../rinks/place";
import { useFrame } from "../../shell/frame";
import { Touches } from "../../shell/side";
import { useStage } from "../../shell/stage";
import { Styles } from "../../shell/styles";
import { dayLabel } from "../../team/format";
import { Button, toast } from "../../ui";
import { usePageDetail } from "../../use-page-search";
import { calendarDay } from "../calendar/dates";
import { hereFact } from "../calendar/here";
import aboveStyles from "../calendar/week-above.css?url";
import { WeekBoard } from "../calendar/week-board";
import boardStyles from "../calendar/week-board.css?url";
import { eventPlan, onDay, weekAhead } from "../calendar/week-marks";
import { useNow } from "../player/shared";
import { type EventRow, type ListedEvent, noReply } from "./event-model";
import { useTeamEvents } from "./events";
import styles from "./events-page.css?url";
import { gameLink } from "./game-links";
import type { ViewProps } from "./gameday";
import { usePlayers } from "./players-read";
import { REPLY_GROUPS, ReplyGroups } from "./reply-tiles";
import { halves, seating } from "./suspension-words";
import { TeamEventRow } from "./team-event-row";
import { RallyTells } from "./tells";

type Colors = NonNullable<ViewProps["team"]["jerseyColors"]>["home"];
const PAST_DAYS = 60;
const daysBefore = (date: string, days: number) =>
  Temporal.PlainDate.from(date).subtract({ days }).toString();

/** The header stands on the page's own paint. */
export function TopPaint({ paint }: { paint: Paint }) {
  const { setTop } = useStage();
  // The place around the page sets its own in the same pass, after this one, and
  // does so again when a page that was hidden while a part of it loaded returns.
  // Leaving hands it back before the next page sets its own.
  useLayoutEffect(() => {
    let here = true;
    queueMicrotask(() => here && setTop({ paint, quiet: false }));
    return () => {
      here = false;
      setTop({ paint: "steel", quiet: false });
    };
  }, [paint, setTop]);
  return null;
}

/** A long table, the guests on both sides of it. */
function Table({
  event,
  colors,
  ghost,
  silent,
  unread,
  onReplies,
}: {
  event: ListedEvent;
  colors?: Colors;
  ghost?: boolean;
  /** Who has not answered, once the team is known. */
  silent?: number;
  /** The read failed: nothing is said about who has replied. */
  unread?: boolean;
  onReplies?: () => void;
}) {
  const answers = event.answers ?? [];
  const { seats, far, near } = seating(answers);
  const side = (guests: typeof answers, where: "far" | "near") => (
    <span className="rally-events-page__table-side" data-side={where}>
      {guests.map((guest) => (
        <span
          key={guest.personId}
          className="rally-events-page__table-chair"
          data-maybe={guest.answer === "maybe" || undefined}
        >
          <Sweater number={guest.numeral} name={guest.name} colors={colors} />
        </span>
      ))}
    </span>
  );
  const counts = event.counts;
  return (
    <div
      className="rally-events-page__table"
      data-off={event.cancelled || undefined}
      data-ghost={ghost || undefined}
      style={{ "--seats": seats } as CSSProperties}
    >
      <span aria-hidden>{side(far, "far")}</span>
      <div className="rally-events-page__table-top">
        {!counts || (!counts.in && !counts.maybe && !counts.out)
          ? !unread && !ghost && <span>No replies yet</span>
          : [
              ...REPLY_GROUPS.map(({ answer, name }) => ({
                name,
                count: counts[answer],
              })),
              { name: NO_REPLY, count: silent ?? 0 },
            ]
              .filter(({ name, count }) => name === "In" || count > 0)
              .map(({ name, count }) => {
                const words = (
                  <>
                    {count} <small>{name.toLowerCase()}</small>
                  </>
                );
                return onReplies ? (
                  <button key={name} type="button" onClick={onReplies}>
                    {words}
                  </button>
                ) : (
                  <span key={name}>{words}</span>
                );
              })}
      </div>
      <span aria-hidden>{side(near, "near")}</span>
    </div>
  );
}

/** Nobody is asked yet: a table laid for the whole team. */
function EmptyTable({ players }: { players?: number }) {
  const chairs = (where: "far" | "near") => (
    <span className="rally-events-page__table-side" data-side={where}>
      {["a", "b", "c", "d", "e"].map((key) => (
        <span key={key} className="rally-events-page__table-chair">
          <i className="rally-events-page__table-free" />
        </span>
      ))}
    </span>
  );
  return (
    <div
      className="rally-events-page__table"
      data-empty=""
      style={{ "--seats": 5 } as CSSProperties}
    >
      <span aria-hidden>{chairs("far")}</span>
      <div className="rally-events-page__table-top">
        {players ? <span>Table for {players}</span> : <span aria-hidden />}
      </div>
      <span aria-hidden>{chairs("near")}</span>
    </div>
  );
}

const shortTime = (at: number, zone: string) => clock(at, zone);

/** The team's events: the next one at its table, then the ones to come. */
export function EventsPage({ team, guild, today }: ViewProps) {
  const zone = today.timeZone;
  const { serverClock } = today;
  const events = useTeamEvents({
    guild,
    team: team.id,
    timeZone: zone,
    serverClock,
    onSaved: (_, id) => {
      if (adding.current) setAdded(id);
    },
  });
  const adding = useRef(false);
  /** The event just added, until it is the one shown and has the keys. */
  const [added, setAdded] = useState<string>();
  const addEvent = () => {
    adding.current = true;
    events.add();
  };
  const past = useTeamEvents({
    guild,
    team: team.id,
    timeZone: zone,
    serverClock,
    range: {
      from: daysBefore(today.date, PAST_DAYS),
      to: today.date,
      day: today.date,
    },
  });
  const chosen = usePageDetail("event");
  const players = usePlayers(guild, team.id);
  const search = useSearch({ strict: false });
  const { pane } = useFrame();
  const [keeping, setKeeping] = useState(false);
  const colors = team.jerseyColors?.home;
  const rows = [...events.rows].sort(
    (a, b) => a.event.startsAt - b.event.startsAt,
  );
  const asked = [...rows, ...past.rows].find(
    ({ event }) => event.id === chosen.value,
  );
  // A link to an event that is neither coming nor lately gone.
  // A read that failed says nothing of what there is.
  const missing = Boolean(
    chosen.value &&
      !asked &&
      !events.busy &&
      !past.busy &&
      !events.failure &&
      !past.failure,
  );
  const shown = asked ?? rows.find(({ event }) => !event.cancelled) ?? rows[0];
  const ended = past.rows
    .filter(
      ({ event }) =>
        !event.cancelled &&
        event.id !== asked?.event.id &&
        !rows.some((row) => row.event.id === event.id),
    )
    .sort((a, b) => b.event.startsAt - a.event.startsAt);

  // What opened the add form is gone or says nothing: the added event is opened and takes the
  // keys, once the form has left and taken its place in the history with it.
  const closed = !events.layers && added;
  const there = shown?.event.id;
  const sought = useRef<string>(undefined);
  useEffect(() => {
    if (!closed) return;
    let frame = 0;
    const go = () => {
      if (document.querySelector("[data-leaving]")) {
        frame = requestAnimationFrame(go);
        return;
      }
      if (there !== closed) {
        // Opened once: one that no read holds is not sought again after another is chosen.
        if (sought.current !== closed) {
          sought.current = closed;
          chosen.open(closed);
        } else if (chosen.value !== closed) {
          adding.current = false;
          setAdded(undefined);
        }
        return;
      }
      const heading = document.querySelector<HTMLElement>(
        ".rally-events-page__band h2",
      );
      if (!heading) return;
      heading.tabIndex = -1;
      heading.focus();
      adding.current = false;
      setAdded(undefined);
    };
    frame = requestAnimationFrame(go);
    return () => cancelAnimationFrame(frame);
  }, [closed, there, chosen.value, chosen.open]);

  const now = useNow(serverClock);
  const plans = rows.map((row) => ({
    row,
    plan: eventPlan({ ...row.event, teamName: team.name }, now),
  }));
  const week = weekAhead(
    plans.map(({ plan }) => plan),
    now,
    zone,
  );
  // One day of the week, chosen on the board. Another week or team starts whole.
  const [picked, setPicked] = useState({ of: "", day: "" });
  const pickedOf = `${team.id} ${week?.first}`;
  const only = week && picked.of === pickedOf ? picked.day : "";
  const theDay = useRef<HTMLDivElement>(null);
  function chooseDay(next: string) {
    const to = next === only ? "" : next;
    setPicked({ of: pickedOf, day: to });
    // Under the next event's band, a phone would not show what the day holds.
    if (to)
      requestAnimationFrame(() => theDay.current && intoView(theDay.current));
  }

  const tell = useContext(RallyTells);
  // Rows of a read still on its way say nothing about how many are coming.
  const coming =
    events.busy || events.failure
      ? undefined
      : rows.filter(({ event }) => !event.cancelled).length;
  useLayoutEffect(() => {
    if (coming !== undefined) tell({ events: { team: team.id, coming } });
  }, [coming, team.id, tell]);

  const page = (paint: Paint, children: ReactNode, below?: ReactNode) => (
    <div className="rally-events-page" data-week={week ? "" : undefined}>
      <Styles href={styles} />
      <TopPaint paint={week ? "black" : paint} />
      {week && (
        <div className="calendar-week-above rally-events-page__week">
          <Styles href={boardStyles} />
          <Styles href={aboveStyles} />
          <WeekBoard
            days={week.days}
            chosen={chosen.value ? `event-${chosen.value}` : null}
            day={only || null}
            choose={({ key }) => chosen.open(key.slice("event-".length))}
            chooseDay={chooseDay}
          />
        </div>
      )}
      <Band paint={paint} className="rally-events-page__band">
        {children}
      </Band>
      {below &&
        (pane ? (
          <Touches
            of={`event:${shown?.event.id ?? "none"}`}
            title={TEAM_EVENTS}
            paint="black"
          >
            {below}
          </Touches>
        ) : (
          <div className="rally-events-page__below">{below}</div>
        ))}
      {events.layers}
    </div>
  );
  const rowsOf = (name: string, items: EventRow[], went = false) =>
    items.length > 0 && (
      <RowList
        label={name}
        cells={{ lead: true, fact: true, badge: true, last: true }}
      >
        {items.map((row) => (
          <TeamEventRow
            key={row.event.id}
            row={row}
            zone={zone}
            went={went}
            open={
              <button type="button" onClick={() => chosen.open(row.event.id)} />
            }
          />
        ))}
      </RowList>
    );
  const list = (name: string, items: EventRow[], went = false) =>
    items.length > 0 && <Group name={name}>{rowsOf(name, items, went)}</Group>;
  const chosenRows =
    week && only
      ? plans
          .filter(({ plan }) => onDay(plan, only, week.first, zone))
          .map(({ row }) => row)
      : [];
  const add = <AddAction onClick={addEvent}>{EVENT_ADD}</AddAction>;

  if (events.failure && !rows.length)
    return page(
      "steel",
      <>
        <Poster as="h2" lines={["Team events"]} cap={0.14} />
        <div className="rally-events-page__stand">{events.failure}</div>
      </>,
    );
  if (!shown && events.busy)
    return page(
      "snow",
      <>
        <p className="rally-events-page__lede" role="status">
          Team events
        </p>
        <Table
          ghost
          event={
            {
              answers: ["a", "b", "c", "d", "e", "f"].map((personId) => ({
                personId,
                numeral: null,
                name: "",
                answer: "in",
              })),
            } as unknown as ListedEvent
          }
        />
      </>,
    );
  if (!shown)
    return page(
      "steel",
      <>
        <p className="rally-events-page__lede">Team events</p>
        <Poster as="h2" lines={["No events", "yet"]} cap={0.19} />
        <EmptyTable players={players.data?.count} />
        <div className="rally-events-page__stand">
          <AddButton variant="primary" size="big" wide onClick={addEvent}>
            {EVENT_ADD}
          </AddButton>
        </div>
      </>,
      list("Past", ended, true) || undefined,
    );

  const { event, pending } = shown;
  // It is over: there is nothing left to change.
  const gone = !rows.includes(shown);
  // The read this event came from says when it has failed.
  const { failure } = gone ? past : events;
  const edit = () => {
    adding.current = false;
    events.edit(event.id);
  };
  const listed = event as ListedEvent;
  const { game } = event;
  const off = event.cancelled;
  const moved = Boolean(
    game && !off && !pending && game.startsAt !== game.linkedStartsAt,
  );
  const dead = Boolean(
    game && !off && ["cancelled", "postponed"].includes(game.status),
  );
  const day = calendarDay(event.startsAt, zone);
  const lede = off
    ? EVENT_CANCELLED_BADGE
    : day === today.date
      ? nightWord(event.startsAt, zone)
      : dayLabel(event.startsAt, Date.now() / 1000, zone);
  /** A time, with its day where the game has moved to another one. */
  const when = (at: number) =>
    game && calendarDay(game.startsAt, zone) !== day
      ? `${dayLabel(at, Date.now() / 1000, zone)}, ${shortTime(at, zone)}`
      : shortTime(at, zone);
  const facts = [
    event.place && {
      key: "place",
      sign: <MapPin aria-hidden />,
      text: <RinkPlace rink={event.place}>{event.place}</RinkPlace>,
    },
    {
      key: "until",
      sign: <Clock3 aria-hidden />,
      text: `Until ${shortTime(event.endsAt, zone)}`,
    },
    ...(off ? [] : hereFact(event.startsAt, zone)).map(
      ({ icon: Sign, text }) => ({
        key: "here",
        sign: <Sign aria-hidden />,
        text,
      }),
    ),
  ].filter((fact) => !!fact && typeof fact === "object");
  const others = rows.filter((row) => row !== shown);
  const roster = players.data?.groups.flatMap((group) => group.players);
  const below = (
    <>
      {listed.answers && (
        <ReplyGroups
          guild={guild}
          team={team.id}
          answers={listed.answers}
          players={roster}
        />
      )}
      {week && only ? (
        <div ref={theDay} className="rally-events-page__day">
          <Group
            name={
              chosenRows.length ? (
                weekdayOf(only, true)
              ) : (
                <span role="status">Nothing on {weekdayOf(only, true)}</span>
              )
            }
            action={
              <Button
                variant="quiet"
                className="calendar-week-above__back"
                onClick={() => chooseDay(only)}
              >
                All events
              </Button>
            }
          >
            {rowsOf(weekdayOf(only, true), chosenRows)}
          </Group>
        </div>
      ) : (
        <>
          {list("Coming up", others)}
          {list("Past", ended, true)}
        </>
      )}
      {!gone && past.failure}
    </>
  );
  return page(
    off ? "steel" : "snow",
    <>
      {missing && (
        <p className="rally-events-page__trouble" role="alert">
          <TriangleAlert aria-hidden data-night />
          <span>Event not found</span>
        </p>
      )}
      {(moved || dead) && game && !gone && (
        <p className="rally-events-page__trouble" role="alert">
          <TriangleAlert aria-hidden data-night />
          <span>
            {dead ? "The game is off" : `Game now ${when(game.startsAt)}`}
          </span>
          <button type="button" onClick={() => edit()}>
            Edit
          </button>
          {moved && !dead && (
            <button
              type="button"
              disabled={keeping}
              onClick={() => {
                setKeeping(true);
                void events.keep(event.id).then((outcome) => {
                  setKeeping(false);
                  if (outcome?.kind === "refused")
                    toast(outcome.message, "error");
                  if (outcome?.kind === "conflict")
                    toast(eventChangedKeep(outcome.by), "error");
                });
              }}
            >
              Keep {when(event.startsAt)}
            </button>
          )}
        </p>
      )}
      <p className="rally-events-page__lede">
        <span>{lede}</span> <small>{shortTime(event.startsAt, zone)}</small>
        {pending && <Badge>{EVENT_TO_SEND}</Badge>}
      </p>
      <Poster as="h2" lines={halves(event.title)} cap={moved ? 0.15 : 0.18} />
      <ul className="rally-events-page__facts">
        {facts.map((fact) => (
          <li key={fact.key}>
            {fact.sign}
            <span>{fact.text}</span>
          </li>
        ))}
        {game && (
          <li>
            <Crest
              team={clubCrest({ name: game.opponent, logo: null, color: null })}
              size={28}
              decorative
            />
            <Link
              {...gameLink(
                search,
                guild,
                { id: game.id, teamId: team.id },
                "game",
                false,
              )}
            >
              {game.opponent}
            </Link>
          </li>
        )}
      </ul>
      <Table
        event={listed}
        colors={colors}
        unread={Boolean(failure)}
        silent={
          roster && listed.answers && noReply(roster, listed.answers).length
        }
        onReplies={
          off || pending || gone ? undefined : () => events.replies(event.id)
        }
      />
      <div className="rally-events-page__stand">
        {failure}
        {!off && !gone && (
          <Button
            variant="primary"
            size="big"
            wide
            disabled={pending}
            onClick={() => edit()}
          >
            <Pencil aria-hidden /> {EVENT_EDIT}
          </Button>
        )}
        <Actions>
          {add}
          {!off && !gone && !game && (
            <Action
              sign={<CalendarClock aria-hidden />}
              disabled={pending}
              onClick={() => edit()}
            >
              Add game
            </Action>
          )}
          {!off && !gone && (
            <Action
              sign={<CalendarX2 aria-hidden />}
              disabled={pending}
              onClick={() => events.cancel(event.id)}
            >
              {EVENT_CANCEL}
            </Action>
          )}
        </Actions>
      </div>
    </>,
    below,
  );
}
