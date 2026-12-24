import { Link, useSearch } from "@tanstack/react-router";
import { CalendarClock, ClipboardList, Clock3 } from "lucide-react";
import { Empty, Plate } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { Slab } from "../../../packages/ui/src/slab";
import { wearOf } from "../../../packages/ui/src/wear";
import { cycles, pairs, passes, WALK_IN } from "../../../src/copy";
import { clock } from "../../../src/core/game-clock";
import { reservationArrival } from "../../../src/session-state";
import { bookedWork, bookingOutcome } from "../../../src/sharpening/work";
import { ApiError, type EventRoster } from "../../client";
import { canRetainWork, useEventRoster } from "../../event-reservations";
import { type SessionParts, SessionWork } from "../../event-view";
import { Ring as Drawn, Ring } from "../../hollows/ring";
import { grindPaths } from "../../routes";
import { sessionWhen } from "../../session-clock";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { Button, SearchField } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import rings from "./rings-page.css?url";
import css from "./session-page.css?url";
import { Rack } from "./session-parts";
import sessions from "./sessions.css?url";
import { cutWords, StockPlace, Unread } from "./stock-parts";

const SIGN = <Sign of="sessions" />;

/** One session: who is booked, in their order, and what their skates took. */
export function SessionPage({ eventId }: { eventId: string }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const query = useEventRoster(guild, eventId);
  const styles = (
    <>
      <Styles href={rings} />
      <Styles href={sessions} />
      <Styles href={css} />
    </>
  );
  if (query.data && canRetainWork(query.error))
    return (
      <>
        {styles}
        <SessionWork
          key={`${guild}:${query.data.id}`}
          event={query.data}
          error={query.error}
          retry={() => void query.refetch()}
          page={PARTS}
        />
      </>
    );
  const missing =
    query.error instanceof ApiError && [400, 404].includes(query.error.status);
  return (
    <>
      {styles}
      <StockPlace id="session" title="Session" sign={SIGN}>
        {query.isPending ? (
          <div className="grind-rings-page__ghosts" aria-busy="true">
            <i />
            <i />
            <i />
            <i />
          </div>
        ) : missing ? (
          <Empty
            poster
            action={
              <Link
                className={buttonClass({ variant: "secondary" })}
                to={grindPaths.sessions}
                search={scopedSearch(search, guild)}
              >
                Sessions
              </Link>
            }
          >
            Session not found
          </Empty>
        ) : (
          <Unread
            said="Couldn’t load this session"
            retry={() => void query.refetch()}
          />
        )}
      </StockPlace>
    </>
  );
}

const PARTS: SessionParts = {
  Head: ({ event, now, open }) => (
    <div className="grind-session-page__head">
      <StockPlace
        id={event.id}
        title={event.description}
        sign={SIGN}
        fact={[
          event.status === "cancelled" && "Cancelled",
          sessionWhen(event, now),
        ]
          .filter(Boolean)
          .join(", ")}
        action={
          open ? (
            <div className="grind-session-page__open">{open}</div>
          ) : undefined
        }
      >
        <Booked event={event} />
      </StockPlace>
    </div>
  ),
  Roster,
  Side,
};

function Booked({ event }: { event: EventRoster }) {
  return (
    <>
      {!!event.capacity && (
        <Rack
          session={
            {
              ...event,
              reservations: event.reservations.map((item) => ({
                ...item,
                player_number: item.number,
                letter: "",
              })),
            } as unknown as Parameters<typeof Rack>[0]["session"]
          }
          zone={event.timeZone}
        />
      )}
      <ul className="grind-session-page__facts">
        {!!event.capacity && (
          <li>
            <ClipboardList size={18} aria-hidden />
            {event.reservations.length} of {event.capacity} booked
          </li>
        )}
        {!!event.slotMinutes && (
          <li>
            <Clock3 size={18} aria-hidden />
            {event.slotMinutes} min slots
          </li>
        )}
      </ul>
    </>
  );
}

function Roster({
  event,
  filter,
  selected,
  busy,
  canScan,
  onSelect,
}: Parameters<SessionParts["Roster"]>[0]) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const { term, setTerm, review, setReview } = filter;
  if (
    !event.reservations.length &&
    !event.walkups.length &&
    !event.walkIns.length
  )
    return (
      <Empty
        action={
          canScan ? (
            <Link
              className={buttonClass({ variant: "secondary" })}
              to={grindPaths.walkIn}
              search={scopedSearch(search, guild, { event: event.id })}
            >
              {WALK_IN}
            </Link>
          ) : undefined
        }
      >
        No reservations
      </Empty>
    );
  const rows = [
    ...[...filter.reservations]
      .sort((a, b) => a.slot - b.slot)
      .map((item) => {
        const outcome = bookingOutcome(item);
        const work = bookedWork(item);
        const was =
          item.actual_hollow_id &&
          item.hollow_id &&
          item.actual_hollow_id !== item.hollow_id &&
          `was ${cutWords(item.hollow_id)}`;
        return {
          id: item.user_id,
          name: item.name,
          number: item.number,
          hollow: item.actual_hollow_id ?? item.hollow_id,
          time: clock(
            reservationArrival(
              event.startsAt,
              { slot: item.slot, hollow_change: item.hollow_change },
              event.slotMinutes,
            ),
            event.timeZone,
          ),
          small:
            outcome === "sharpened"
              ? [work.passes !== null && passes(work.passes), was]
                  .filter(Boolean)
                  .join(", ")
              : outcome && "Not sharpened",
          act: outcome ? "Correct" : "Complete",
        };
      }),
    ...filter.unsharpened.map((item) => ({
      id: item.user_id,
      name: item.name,
      number: item.number,
      hollow: item.hollow_id,
      time: WALK_IN,
      small: item.completed_at ? "Not sharpened" : "",
      act: item.completed_at ? "Correct" : "Complete",
    })),
    ...filter.walkIns.map((item) => ({
      id: item.user_id,
      name: item.name,
      number: item.number,
      hollow: item.hollow_id,
      time: WALK_IN,
      small:
        item.passes_per_blade === null ? "" : passes(item.passes_per_blade),
      act: "Receipt",
    })),
  ];
  return (
    <>
      <search className="grind-session-page__bar" aria-label="Reservations">
        <SearchField
          label="Name or number"
          hideLabel
          value={term}
          onChange={(event) => setTerm(event.currentTarget.value)}
          placeholder="Name or number"
        />
        <Slab
          label="Show"
          options={[
            { value: "all", label: "All" },
            { value: "pending", label: "To do" },
            { value: "reviewed", label: "Done" },
          ]}
          value={review}
          onChange={setReview}
        />
      </search>
      {rows.length ? (
        <ul className="grind-session-page__list">
          {rows.map((row) => (
            <li
              key={row.id}
              data-wear={wearOf(row.id)}
              data-chosen={selected === row.id || undefined}
            >
              <time>{row.time}</time>
              <Plate number={row.number} />
              <div>
                <strong>{row.name}</strong>
                {row.small && <small>{row.small}</small>}
              </div>
              <b>
                {row.hollow && (
                  <>
                    <Drawn id={row.hollow} small /> {cutWords(row.hollow)}
                  </>
                )}
              </b>
              <Button
                data-player={row.id}
                aria-label={`${row.act}, ${row.name}`}
                aria-current={selected === row.id || undefined}
                data-tour={
                  filter.latestReview?.user_id === row.id
                    ? "grind-open-receipt"
                    : undefined
                }
                disabled={busy}
                onClick={() => onSelect(row.id)}
              >
                {row.act}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <Empty
          action={
            <Button
              onClick={() => {
                setTerm("");
                setReview("all");
              }}
            >
              Show everybody
            </Button>
          }
        >
          {review === "pending" && !term.trim()
            ? "Every pair is done"
            : "Nobody like that"}
        </Empty>
      )}
    </>
  );
}

function Side({ review }: Parameters<SessionParts["Side"]>[0]) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  if (!review.rings.length) return null;
  return (
    <section
      className="grind-session-page__rings"
      data-tour="grind-usage"
      aria-label="Rings"
    >
      <h2>Rings</h2>
      <p>
        {[
          review.pairs === null ? "Pairs unknown" : pairs(review.pairs),
          review.cycles === null ? "cycles unknown" : cycles(review.cycles),
        ].join(", ")}
      </p>
      <ul>
        {review.rings.map((ring) => (
          <li key={ring.hollow}>
            {ring.hollow && <Ring id={ring.hollow} />}
            <strong>
              {ring.hollow ? (
                <>
                  <Drawn id={ring.hollow} small /> {cutWords(ring.hollow)}
                </>
              ) : (
                "Unknown hollow"
              )}
              <small>
                {ring.entries
                  .map((work) =>
                    work.passes === null
                      ? work.name
                      : `${work.name} ${passes(work.passes)}`,
                  )
                  .join(", ")}
              </small>
            </strong>
            {ring.cycles !== null && cycles(ring.cycles)}
          </li>
        ))}
      </ul>
      <Link
        className={buttonClass({ variant: "secondary" })}
        to={grindPaths.hollows}
        search={scopedSearch(search, guild)}
      >
        All rings
      </Link>
    </section>
  );
}
