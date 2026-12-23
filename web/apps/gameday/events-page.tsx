import { Temporal } from "@js-temporal/polyfill";
import { Link, useSearch } from "@tanstack/react-router";
import {
  CalendarClock,
  CalendarX2,
  Clock3,
  MapPin,
  Pencil,
  Plus,
  TriangleAlert,
} from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useState,
} from "react";
import {
  Action,
  Actions,
  Badge,
  Band,
  DayBlock,
  Group,
  ListRow,
  Plate,
  Poster,
  RowList,
  Sweater,
} from "../../../packages/ui/src";
import type { Paint } from "../../../packages/ui/src/paint";
import {
  EVENT_ADD,
  EVENT_CANCEL,
  EVENT_CANCELLED_BADGE,
  EVENT_EDIT,
  EVENT_TO_SEND,
} from "../../../src/copy";
import { clock } from "../../../src/core/game-clock";
import { Crest, clubCrest } from "../../brand";
import { useFrame } from "../../shell/frame";
import { Touches } from "../../shell/side";
import { useStage } from "../../shell/stage";
import { Styles } from "../../shell/styles";
import { dayLabel } from "../../team/format";
import { Button, toast } from "../../ui";
import { usePageDetail } from "../../use-page-search";
import { calendarDay } from "../calendar/dates";
import type { EventRow, ListedEvent } from "./event-model";
import { REPLY_GROUPS } from "./event-relations";
import { useTeamEvents } from "./events";
import styles from "./events-page.css?url";
import { gameLink } from "./game-links";
import type { ViewProps } from "./gameday";
import { usePlayers } from "./players-read";
import { halves, seating } from "./suspension-words";

type Colors = NonNullable<ViewProps["team"]["jerseyColors"]>["home"];
const PAST_DAYS = 60;
const daysBefore = (date: string, days: number) =>
  Temporal.PlainDate.from(date).subtract({ days }).toString();

/** The header stands on the page's own paint. */
export function TopPaint({ paint }: { paint: Paint }) {
  const { setTop } = useStage();
  // After the layout effects: the place around the page has set its own by then.
  useEffect(() => setTop({ paint, quiet: false }), [paint, setTop]);
  // Leaving hands it back before the next page sets its own.
  useLayoutEffect(
    () => () => setTop({ paint: "steel", quiet: false }),
    [setTop],
  );
  return null;
}

/** A long table, the guests on both sides of it. */
function Table({
  event,
  colors,
  ghost,
  onReplies,
}: {
  event: ListedEvent;
  colors?: Colors;
  ghost?: boolean;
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
        {!counts || (!counts.in && !counts.maybe && !counts.out) ? (
          <span>No replies yet</span>
        ) : (
          REPLY_GROUPS.filter(
            ({ answer }) => answer === "in" || counts[answer] > 0,
          ).map(({ answer, name }) => {
            const words = (
              <>
                {counts[answer]} <small>{name.toLowerCase()}</small>
              </>
            );
            return onReplies ? (
              <button key={answer} type="button" onClick={onReplies}>
                {words}
              </button>
            ) : (
              <span key={answer}>{words}</span>
            );
          })
        )}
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
  });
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
  const shown =
    rows.find(({ event }) => event.id === chosen.value) ??
    rows.find(({ event }) => !event.cancelled) ??
    rows[0];
  const ended = past.rows
    .filter(
      ({ event }) =>
        !event.cancelled && !rows.some((row) => row.event.id === event.id),
    )
    .sort((a, b) => b.event.startsAt - a.event.startsAt);

  const page = (paint: Paint, children: ReactNode, below?: ReactNode) => (
    <div className="rally-events-page">
      <Styles href={styles} />
      <TopPaint paint={paint} />
      <Band paint={paint} className="rally-events-page__band">
        {children}
      </Band>
      {below &&
        (pane ? (
          <Touches
            of={`event:${shown?.event.id ?? "none"}`}
            title="Team events"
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
  const list = (name: string, items: EventRow[], went = false) =>
    items.length > 0 && (
      <Group name={name}>
        <RowList
          label={name}
          cells={{ lead: true, fact: true, badge: true, last: !went }}
        >
          {items.map(({ event, pending }) => (
            <ListRow
              key={event.id}
              name={event.title}
              meta={[shortTime(event.startsAt, zone), event.place]
                .filter(Boolean)
                .join(", ")}
              lead={
                <DayBlock
                  weekday={dayLabel(event.startsAt, zone).slice(0, 3)}
                  date={Number(calendarDay(event.startsAt, zone).slice(8))}
                />
              }
              fact={
                event.counts
                  ? `${event.counts.in} ${went ? "went" : "in"}`
                  : undefined
              }
              badge={
                pending ? (
                  <Badge>{EVENT_TO_SEND}</Badge>
                ) : event.cancelled ? (
                  <Badge>{EVENT_CANCELLED_BADGE}</Badge>
                ) : undefined
              }
              open={
                went ? undefined : (
                  <button type="button" onClick={() => chosen.open(event.id)} />
                )
              }
            />
          ))}
        </RowList>
      </Group>
    );
  const add = (
    <Action sign={<Plus aria-hidden />} onClick={events.add}>
      {EVENT_ADD}
    </Action>
  );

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
          <Button variant="primary" size="big" wide onClick={events.add}>
            <Plus aria-hidden /> {EVENT_ADD}
          </Button>
        </div>
      </>,
      list("Past", ended, true) || undefined,
    );

  const { event, pending } = shown;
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
      ? "Tonight"
      : dayLabel(event.startsAt, zone);
  const facts = [
    event.place && {
      key: "place",
      sign: <MapPin aria-hidden />,
      text: event.place,
    },
    {
      key: "until",
      sign: <Clock3 aria-hidden />,
      text: `Until ${shortTime(event.endsAt, zone)}`,
    },
  ].filter((fact) => !!fact && typeof fact === "object");
  const others = rows.filter((row) => row !== shown);
  const answers = listed.answers ?? [];
  const below = (
    <>
      <Group
        name="Replies"
        none={answers.length ? undefined : "No replies yet"}
      >
        {answers.length > 0 &&
          REPLY_GROUPS.map(({ answer, name }) => {
            const said = answers.filter((guest) => guest.answer === answer);
            return (
              said.length > 0 && (
                <div key={answer} className="rally-events-page__replies">
                  <h3>
                    {name} <span>{said.length}</span>
                  </h3>
                  <ul>
                    {said.map((guest) => (
                      <li key={guest.personId}>
                        <Plate number={guest.numeral} />
                        <span>{guest.name}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )
            );
          })}
      </Group>
      {list("Coming up", others)}
      {list("Past", ended, true)}
    </>
  );
  return page(
    off ? "steel" : "snow",
    <>
      {(moved || dead) && game && (
        <p className="rally-events-page__trouble" role="alert">
          <TriangleAlert aria-hidden data-night />
          <span>
            {dead
              ? "The game is off"
              : `Game now ${shortTime(game.startsAt, zone)}`}
          </span>
          <button type="button" onClick={() => events.edit(event.id)}>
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
                });
              }}
            >
              Keep {shortTime(event.startsAt, zone)}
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
        onReplies={off || pending ? undefined : () => events.replies(event.id)}
      />
      <div className="rally-events-page__stand">
        {!off && (
          <Button
            variant="primary"
            size="big"
            wide
            disabled={pending}
            onClick={() => events.edit(event.id)}
          >
            <Pencil aria-hidden /> {EVENT_EDIT}
          </Button>
        )}
        <Actions>
          {add}
          {!off && (
            <Action
              sign={<CalendarClock aria-hidden />}
              disabled={pending}
              onClick={() => events.edit(event.id)}
            >
              {game ? "Change game" : "Add game"}
            </Action>
          )}
          {!off && (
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
