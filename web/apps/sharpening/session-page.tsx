import { Link, useSearch } from "@tanstack/react-router";
import {
  CalendarClock,
  Check,
  ClipboardList,
  Clock3,
  Keyboard,
  ScanLine,
  Ticket,
} from "lucide-react";
import type { ReactNode } from "react";
import { Empty, Plate } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { Slab } from "../../../packages/ui/src/slab";
import { wearOf } from "../../../packages/ui/src/wear";
import { cycles, pairs, passes, WALK_IN } from "../../../src/copy";
import { clock } from "../../../src/core/game-clock";
import { OFFERS_LIVE } from "../../../src/core/offers";
import { reservationArrival } from "../../../src/session-state";
import { bookedWork, bookingOutcome } from "../../../src/sharpening/work";
import { ApiError, appHref, type EventRoster, embedded } from "../../client";
import { canRetainWork, useEventRoster } from "../../event-reservations";
import {
  type PairProps,
  type SessionParts,
  SessionWork,
} from "../../event-view";
import { Ring as Drawn, Ring } from "../../hollows/ring";
import { PageActions } from "../../list";
import { grindPaths, routePaths } from "../../routes";
import { RowMenuItem } from "../../row-menu";
import { sessionWhen } from "../../session-clock";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { Button, Failure, SearchField, toast } from "../../ui";
import { ExternalLink, scopedSearch, useWorkspace } from "../../workspace";
import { PairWork } from "./pair";
import pair from "./pair.css?url";
import { usePairWays } from "./pair-ways";
import receipt from "./receipt.css?url";
import rings from "./rings-page.css?url";
import { RowsWaiting } from "./rows-waiting";
import css from "./session-page.css?url";
import { Rack } from "./session-parts";
import sessions from "./sessions.css?url";
import { cutWords, StockPlace, Unread } from "./stock-parts";

const SIGN = <Sign of="sessions" />;

/**
 * One session: who is booked, in their order, and what their skates took.
 * `quiet` is Front Office's volume of the same page.
 */
export function SessionPage({
  eventId,
  quiet = false,
}: {
  eventId: string;
  quiet?: boolean;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const query = useEventRoster(guild, eventId);
  const styles = (
    <>
      <Styles href={rings} />
      <Styles href={sessions} />
      <Styles href={css} />
      <Styles href={pair} />
      <Styles href={receipt} />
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
          page={quiet ? QUIET : PARTS}
          quiet={quiet}
        />
      </>
    );
  const missing =
    query.error instanceof ApiError && [400, 404].includes(query.error.status);
  // Front Office waits for the name: a bone in the heading's place, never "Session" first.
  if (quiet && query.isPending)
    return (
      <>
        {styles}
        <div className="grind-session-page__waiting" aria-busy="true">
          <StockPlace id="session" title="Session" sign={SIGN}>
            <RowsWaiting said="Loading session" />
          </StockPlace>
        </div>
      </>
    );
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
        ) : quiet ? (
          <Failure
            error={
              missing
                ? (query.error as Error)
                : new Error("Couldn’t load this session")
            }
            retry={() => void query.refetch()}
            action={
              missing ? (
                <Link
                  className="button"
                  to="/sessions"
                  search={scopedSearch(search, guild)}
                >
                  Sessions
                </Link>
              ) : undefined
            }
          />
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

const headOf =
  (quiet: boolean): SessionParts["Head"] =>
  ({ event, now, open }) => (
    <div className="grind-session-page__head">
      <StockPlace
        id={event.id}
        title={event.description}
        sign={SIGN}
        fact={
          quiet
            ? event.status === "cancelled" &&
              `Cancelled, ${sessionWhen(event, now)}`
            : [
                event.status === "cancelled" && "Cancelled",
                sessionWhen(event, now),
              ]
                .filter(Boolean)
                .join(", ")
        }
        action={
          quiet ? (
            <Menu event={event} scan={!!open} />
          ) : open ? (
            <div className="grind-session-page__open">{open}</div>
          ) : undefined
        }
      >
        <Booked event={event} now={now} quiet={quiet} scan={!!open} />
      </StockPlace>
    </div>
  );

const PARTS: SessionParts = {
  Head: headOf(false),
  Roster,
  Side,
  Player: SessionPair,
};
const QUIET: SessionParts = {
  Head: headOf(true),
  Roster: (props) => <Roster {...props} quiet />,
  Side: (props) => <Side {...props} quiet />,
  Player: (props) => <SessionPair {...props} quiet />,
};

/** The pair of a row: the sheet the bench opens too. */
function SessionPair({
  event,
  player,
  name,
  close,
  settle,
  error,
  retry,
  leaving,
  quiet,
}: PairProps & { quiet?: boolean }) {
  const ways = usePairWays(player, event);
  const { scope } = ways;
  return (
    <PairWork
      quiet={quiet}
      leaving={leaving}
      player={player}
      name={name}
      event={event}
      stop={
        error
          ? {
              said: "Couldn’t load this session",
              fix: { label: "Try again", run: retry },
            }
          : undefined
      }
      onClose={close}
      onRemove={async () => {
        settle(true);
        await ways.remove(name, close);
        settle(false);
      }}
      onDone={(outcome, said, who, completedAt) => {
        if (outcome !== "corrected") close();
        toast(`${who}, ${said}`, said === "sharpened" ? "success" : "neutral", {
          scope,
          undo:
            outcome !== "corrected" && completedAt
              ? () => ways.undo(completedAt)
              : undefined,
        });
      }}
    />
  );
}

/** The hand-off to Grind's scanner. The Activity cannot use a camera, so it opens outside. */
function scanner(
  guild: string,
  event: string,
  search: Parameters<typeof scopedSearch>[0],
  children: ReactNode,
  className?: string,
) {
  return embedded ? (
    <ExternalLink
      className={className}
      href={appHref(
        `/apps/sharpening?guild=${encodeURIComponent(guild)}&event=${encodeURIComponent(event)}`,
      )}
    >
      {children}
    </ExternalLink>
  ) : (
    <Link
      className={className}
      to={routePaths.scan}
      search={scopedSearch(search, guild, { event })}
    >
      {children}
    </Link>
  );
}

/** What else Front Office's session page offers. */
function Menu({ event, scan }: { event: EventRoster; scan: boolean }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <PageActions>
      <RowMenuItem
        render={
          <Link
            to="/sessions"
            search={scopedSearch(search, guild, {
              session: event.id,
              range: search.range,
            })}
          />
        }
      >
        Sessions
      </RowMenuItem>
      {scan && (
        <RowMenuItem render={scanner(guild, event.id, search, "Open in Grind")}>
          Open in Grind
        </RowMenuItem>
      )}
    </PageActions>
  );
}

function Booked({
  event,
  now,
  quiet,
  scan,
}: {
  event: EventRoster;
  now: number;
  quiet: boolean;
  scan: boolean;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const done = event.reservations.filter((item) => bookingOutcome(item)).length;
  return (
    <>
      {!!event.capacity && (
        <Rack
          history={quiet ? null : grindPaths.history}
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
      <ul
        className={`grind-session-page__facts${quiet ? " grind-session-page__facts--quiet" : ""}`}
      >
        {quiet && event.status !== "cancelled" && (
          <li>
            <CalendarClock size={18} aria-hidden />
            {sessionWhen(event, now)}
          </li>
        )}
        {!!event.capacity && (
          <li>
            <ClipboardList size={18} aria-hidden />
            {event.reservations.length} of {event.capacity} booked
          </li>
        )}
        {quiet && !!event.reservations.length && (
          <li>
            <Check size={18} aria-hidden />
            {done} of {event.reservations.length} done
          </li>
        )}
        {!!event.slotMinutes && (
          <li>
            <Clock3 size={18} aria-hidden />
            {event.slotMinutes} min slots
          </li>
        )}
        {quiet && OFFERS_LIVE && event.offers.sent > 0 && (
          <li>
            <Ticket size={18} aria-hidden />
            Offers: {event.offers.sent} sent, {event.offers.reserved} reserved,{" "}
            {event.offers.open} open
          </li>
        )}
      </ul>
      {quiet && scan && (
        <div className="grind-session-page__scan">
          {scanner(
            guild,
            event.id,
            search,
            <>
              <ScanLine size={18} aria-hidden />
              Scan label
            </>,
            buttonClass({ variant: "secondary" }),
          )}
          <Link
            className={buttonClass({ variant: "secondary" })}
            to={grindPaths.walkIn}
            search={scopedSearch(search, guild, { event: event.id })}
          >
            <Keyboard size={18} aria-hidden />
            Code
          </Link>
        </div>
      )}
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
  quiet = false,
}: Parameters<SessionParts["Roster"]>[0] & { quiet?: boolean }) {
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
  // Front Office has one thing to do: the next pair, while none is open.
  const next =
    quiet && !selected ? rows.find((row) => row.act === "Complete") : undefined;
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
              data-next={next?.id === row.id || undefined}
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
                variant={next?.id === row.id ? "primary" : undefined}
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

function Side({
  review,
  quiet = false,
}: Parameters<SessionParts["Side"]>[0] & { quiet?: boolean }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  if (!review.rings.length) return null;
  return (
    <section
      className="grind-session-page__rings"
      data-tour="grind-usage"
      aria-label="Rings"
    >
      <header>
        <h2>Rings</h2>
        <p>
          {[
            review.pairs === null ? "Pairs unknown" : pairs(review.pairs),
            review.cycles === null ? "cycles unknown" : cycles(review.cycles),
          ].join(", ")}
        </p>
      </header>
      <ul>
        {review.rings.map((ring) => (
          <li key={ring.hollow}>
            {ring.hollow && <Ring id={ring.hollow} />}
            <strong>
              {ring.hollow ? <>{cutWords(ring.hollow)}</> : "Unknown hollow"}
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
        to={quiet ? "/hollows" : grindPaths.hollows}
        search={scopedSearch(search, guild)}
      >
        All rings
      </Link>
    </section>
  );
}
