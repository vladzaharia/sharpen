import { Link, useSearch } from "@tanstack/react-router";
import { Check, X } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { DayBlock, Plate } from "../../../packages/ui/src";
import { wearOf } from "../../../packages/ui/src/wear";
import { counted } from "../../../src/copy";
import { clock, gameDateTime, weekdayOf } from "../../../src/core/game-clock";
import { bookingOutcome } from "../../../src/sharpening/work";
import { grindPaths } from "../../routes";
import { scopedSearch, useWorkspace } from "../../workspace";
import { type Peg, pegs, sharpened } from "./session-facts";
import { booked, pendingPost, type Session } from "./session-status";
import { cutWords } from "./stock-parts";

const short = (seconds: number, zone: string) =>
  clock(seconds, zone).replace(/\s?[AP]M$/, "");

function Hanger({ peg, zone }: { peg: Peg; zone: string }) {
  const { booking } = peg;
  const time = <time>{short(peg.startsAt, zone)}</time>;
  if (!booking)
    return (
      <>
        <span className="sr-only">Open,</span>
        <i aria-hidden="true" />
        {time}
      </>
    );
  const outcome = bookingOutcome(booking);
  const numbered = Boolean(booking.player_number);
  return (
    <>
      <b aria-hidden="true">
        {numbered && booking.hollow_id && <Cut id={booking.hollow_id} />}
      </b>
      <span className="sr-only">
        {booking.name}
        {booking.hollow_id && `, ${cutWords(booking.hollow_id)}`}
        {outcome === "sharpened" && ", sharpened"}
        {outcome === "not-sharpened" && ", not sharpened"},
      </span>
      <span className="grind-sessions__plate" aria-hidden="true">
        {numbered ? (
          <Plate
            number={booking.player_number}
            letter={booking.letter as never}
          />
        ) : (
          <span className="grind-sessions__cut">
            {booking.hollow_id ? (
              <Cut id={booking.hollow_id} />
            ) : (
              booking.name.slice(0, 1)
            )}
          </span>
        )}
        {outcome && (
          <em>
            {outcome === "sharpened" ? (
              <Check size={14} strokeWidth={4} />
            ) : (
              <X size={14} strokeWidth={4} />
            )}
          </em>
        )}
      </span>
      {time}
    </>
  );
}

function Cut({ id }: { id: string }) {
  const [size, ...rest] = cutWords(id).split(" ");
  return (
    <>
      {size}
      {rest.length > 0 && <small> {rest.join(" ")}</small>}
    </>
  );
}

/** How many slots stand side by side where there is little room and where there is plenty. */
const across = (slots: number) =>
  ({
    "--few": slots > 8 ? 6 : 4,
    "--many": slots > 12 ? Math.min(12, Math.ceil(slots / 2)) : slots,
  }) as CSSProperties;

/** The shelf before anybody is on it. */
export function Shelf({
  slots,
  children,
}: {
  slots: number;
  children?: (slot: number) => ReactNode;
}) {
  return (
    <ol
      className="grind-sessions__rack"
      aria-hidden="true"
      style={across(slots)}
    >
      {Array.from({ length: slots }, (_, slot) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a slot is its number
        <li key={slot} data-open>
          <i />
          {children && <time>{children(slot)}</time>}
        </li>
      ))}
    </ol>
  );
}

/** The skates of a session on their shelf, a slot to a place. */
export function Rack({
  session,
  zone,
  history = grindPaths.history,
  plate,
}: {
  session: Session;
  zone: string;
  /** Where a pair opens; Front Office passes null for its own session page. */
  history?: typeof grindPaths.history | null;
  /** The largest a number plate gets, in pixels; the rack's own size without it. */
  plate?: number;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const list = pegs(session);
  return (
    <ol
      className="grind-sessions__rack"
      aria-label={`${counted(list.length, "slot")}, ${session.reservations.length} booked`}
      data-part={list.some((peg) => peg.booking?.completed_at) || undefined}
      style={
        {
          ...across(list.length),
          ...(plate && { "--room": `${plate}px` }),
        } as CSSProperties
      }
    >
      {list.map((peg) => (
        <li
          key={peg.slot}
          data-open={!peg.booking || undefined}
          data-done={peg.booking && bookingOutcome(peg.booking)}
        >
          {peg.booking ? (
            <Link
              to={history ?? "/events/$eventId"}
              params={history ? {} : { eventId: session.id }}
              search={scopedSearch(search, guild, {
                ...(history ? { event: session.id } : {}),
                reservation: peg.booking.user_id,
              })}
            >
              <Hanger peg={peg} zone={zone} />
            </Link>
          ) : (
            <Hanger peg={peg} zone={zone} />
          )}
        </li>
      ))}
    </ol>
  );
}

/** The one thing out of the ordinary, else how many are booked or were sharpened. */
function Standing({
  session,
  past,
  now,
}: {
  session: Session;
  past: boolean;
  now: number;
}) {
  if (session.cancelled)
    return (
      <span data-tone="off">
        Cancelled
        {sharpened(session) > 0 && `, ${sharpened(session)} sharpened`}
      </span>
    );
  const post = pendingPost(session, now);
  if (post === "failed") return <span data-tone="bad">Post failed</span>;
  if (post === "retrying") return <span data-tone="warn">Retrying</span>;
  if (past)
    return (
      <span>
        {sharpened(session)} of {session.reservations.length} sharpened
      </span>
    );
  if (session.capacity > 0 && session.reservations.length >= session.capacity)
    return <span>Full</span>;
  return <span>{booked(session)}</span>;
}

export function SessionRow({
  session,
  past = false,
  now,
  zone,
  chosen,
  menu,
  onOpen,
}: {
  session: Session;
  past?: boolean;
  now: number;
  zone: string;
  chosen: boolean;
  menu: ReactNode;
  onOpen: () => void;
}) {
  const start = gameDateTime(session.startsAt, zone);
  const waiting =
    pendingPost(session, now) === "waiting" &&
    session.publishAt &&
    session.publishAt > now
      ? gameDateTime(session.publishAt, zone)
      : undefined;
  return (
    <li
      className="grind-sessions__row"
      data-wear={wearOf(session.id)}
      data-off={session.cancelled || undefined}
    >
      <time dateTime={start.toPlainDate().toString()}>
        <DayBlock weekday={weekdayOf(start)} date={start.day} />
      </time>
      <button
        type="button"
        data-session={session.id}
        aria-haspopup="dialog"
        aria-current={chosen || undefined}
        onClick={onOpen}
      >
        <strong>{session.description}</strong>
        <small>
          {clock(session.startsAt, zone)}
          {waiting && `, posts ${weekdayOf(waiting)} ${waiting.day}`}
        </small>
        {!past && !session.cancelled && (
          <span className="grind-sessions__ticks" aria-hidden="true">
            {pegs(session).map((peg) => (
              <i
                key={peg.slot}
                data-on={
                  peg.slot < session.reservations.length ? "" : undefined
                }
              />
            ))}
          </span>
        )}
      </button>
      <Standing session={session} past={past} now={now} />
      <span className="grind-sessions__more">{menu}</span>
    </li>
  );
}
