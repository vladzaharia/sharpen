import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import {
  ArrowLeft,
  CalendarClock,
  Check,
  ClipboardList,
  Clock3,
  Keyboard,
  ScanLine,
  Ticket,
} from "lucide-react";
import type { ReactNode } from "react";
import { Chips, Empty, Plate } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { wearOf } from "../../../packages/ui/src/wear";
import { cycles, GO_TO_BENCH, pairs, passes, WALK_IN } from "../../../src/copy";
import { clock } from "../../../src/core/game-clock";
import { OFFERS_LIVE } from "../../../src/core/offers";
import { reservationArrival } from "../../../src/session-state";
import { bookedWork, bookingOutcome } from "../../../src/sharpening/work";
import {
  ApiError,
  appHref,
  dashboardQuery,
  type EventRoster,
  embedded,
} from "../../client";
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
import { WorkStyles } from "../../sharpening";
import { PageBack } from "../../shell/back";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { Button, IconButton, SearchField, toast } from "../../ui";
import { ExternalLink, scopedSearch, useWorkspace } from "../../workspace";
import { SessionActions } from "../office/sessions/page-actions";
import { FailedRead, LoadingRows, NameComing, NotHere } from "../office/states";
import { Bare } from "./bench/state";
import bench from "./bench.css?url";
import { PairWork } from "./pair";
import pair from "./pair.css?url";
import { usePairWays } from "./pair-ways";
import receipt from "./receipt.css?url";
import rings from "./rings-page.css?url";
import { matchingSkates } from "./roster";
import css from "./session-page.css?url";
import { Rack } from "./session-parts";
import sessions from "./sessions.css?url";
import { cutWords, StockPlace, Unread } from "./stock-parts";
import { StockScene } from "./stock-scene";

const SIGN = <Sign of="calendar" />;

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
  // Front Office's actions come with the page, so that no line arrives under the reader.
  const actions = useQuery({ ...dashboardQuery(guild), enabled: quiet });
  const waits = quiet && actions.isLoading;
  const styles = (
    <>
      <WorkStyles />
      <Styles href={rings} />
      <Styles href={sessions} />
      <Styles href={css} />
      <Styles href={pair} />
      <Styles href={receipt} />
    </>
  );
  if (query.data && !waits && canRetainWork(query.error))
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
  if (quiet && missing)
    return (
      <NotHere
        id="session"
        title="Session"
        sign={SIGN}
        action={
          <Link
            className="button button--primary"
            to="/sessions"
            search={scopedSearch(search, guild)}
          >
            Sessions
          </Link>
        }
      >
        Session not found
      </NotHere>
    );
  if (quiet && (query.isPending || waits))
    return (
      <>
        {styles}
        <NameComing>
          <StockPlace id="session" title="Session" sign={SIGN}>
            <LoadingRows what="the session" />
          </StockPlace>
        </NameComing>
      </>
    );
  if (quiet)
    return (
      <>
        {styles}
        <StockPlace id="session" title="Session" sign={SIGN}>
          <FailedRead
            what="the session"
            error={query.error}
            retry={() => void query.refetch()}
          />
        </StockPlace>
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
        ) : missing ? (
          <StockScene lines={["Session", "not found"]} art="session">
            <Link
              className={buttonClass({
                variant: "primary",
                size: "big",
                wide: true,
              })}
              to={grindPaths.sessions}
              search={scopedSearch(search, guild)}
            >
              Sessions
            </Link>
          </StockScene>
        ) : (
          <Unread
            page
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
        way={quiet ? <Way event={event} /> : undefined}
        action={
          quiet ? (
            <Menu event={event} scan={!!open} />
          ) : open ? (
            <div className="grind-session-page__open">{open}</div>
          ) : undefined
        }
      >
        <Booked event={event} now={now} quiet={quiet} scan={!!open} />
        {!quiet && open && (
          <div className="grind-session-page__bench">{open}</div>
        )}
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
  // Front Office changes or cancels a session after its list, cancelling last.
  Roster: (props) => (
    <>
      <Roster {...props} quiet />
      <SessionActions id={props.event.id} />
    </>
  ),
  Side: (props) => <Side {...props} quiet />,
  Player: (props) => <SessionPair {...props} quiet />,
};

/** The bench's own scene, for a session nobody booked. */
function NoBookings({
  event,
  canScan,
  quiet,
}: {
  event: EventRoster;
  canScan: boolean;
  quiet: boolean;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  // "Go to bench" over it is the green one.
  const add = canScan && (
    <Link
      className={buttonClass({
        variant: "secondary",
        ...(!quiet && { size: "big", wide: true }),
      })}
      to={grindPaths.walkIn}
      search={scopedSearch(search, guild, { event: event.id })}
    >
      {WALK_IN}
    </Link>
  );
  if (quiet) return <Empty action={add || undefined}>No bookings</Empty>;
  return (
    <>
      <Styles href={bench} />
      <Bare lines={["No bookings"]}>{add}</Bare>
    </>
  );
}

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
  if (!scan) return null;
  return (
    <PageActions>
      <RowMenuItem render={scanner(guild, event.id, search, GO_TO_BENCH)}>
        {GO_TO_BENCH}
      </RowMenuItem>
    </PageActions>
  );
}

/** Back to the list, with this session beside it. */
function Way({ event }: { event: EventRoster }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const back = () =>
    void navigate({
      to: "/sessions",
      search: scopedSearch(search, guild, {
        session: event.id,
        range: search.range,
      }),
    });
  return (
    <>
      <PageBack onBack={back} />
      <IconButton label="All sessions" onClick={back}>
        <ArrowLeft size={20} aria-hidden />
      </IconButton>
    </>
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

/** The half of the day steps back where the row is narrow. */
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
    return <NoBookings event={event} canScan={canScan} quiet={quiet} />;
  const rows = [
    ...[...filter.reservations]
      .sort((a, b) => a.slot - b.slot)
      .map((item) => {
        const outcome = bookingOutcome(item);
        const work = bookedWork(item);
        // The time of the place on the rack; when the player comes is said beside it.
        const at = event.startsAt + item.slot * event.slotMinutes * 60;
        const arrival = reservationArrival(
          event.startsAt,
          { slot: item.slot, hollow_change: item.hollow_change },
          event.slotMinutes,
        );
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
          time: clock(at, event.timeZone),
          small:
            outcome === "sharpened"
              ? [work.passes !== null && passes(work.passes), was]
                  .filter(Boolean)
                  .join(", ")
              : outcome
                ? "Not sharpened"
                : arrival !== at && `Arrives ${clock(arrival, event.timeZone)}`,
          act: outcome ? "Correct" : "Sharpen",
        };
      }),
    ...filter.unsharpened.map((item) => ({
      id: item.user_id,
      name: item.name,
      number: item.number,
      hollow: item.hollow_id,
      time: WALK_IN,
      small: item.completed_at ? "Not sharpened" : "",
      act: item.completed_at ? "Correct" : "Sharpen",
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
  const count = (value: string) => {
    const found = matchingSkates(event, term, value);
    return (
      found.reservations.length +
      found.unsharpened.length +
      found.walkIns.length
    );
  };
  // Front Office has one thing to do: the next pair, while none is open.
  const next =
    quiet && !selected ? rows.find((row) => row.act === "Sharpen") : undefined;
  return (
    <>
      <search className="grind-session-page__bar" aria-label="Bookings">
        <SearchField
          label="Name or number"
          hideLabel
          value={term}
          onChange={(event) => setTerm(event.currentTarget.value)}
          placeholder="Name or number"
        />
        <Chips
          label="Show"
          single
          options={[
            { value: "all", label: "All", count: count("all") },
            { value: "pending", label: "To do", count: count("pending") },
            { value: "reviewed", label: "Done", count: count("reviewed") },
          ]}
          value={[review]}
          onChange={([value]) => value && setReview(value)}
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
              <Plate number={row.number} name={row.name} />
              <div>
                <strong>{row.name}</strong>
                {row.small && <small data-wide>{row.small}</small>}
                <small data-narrow>
                  {[
                    row.time,
                    row.small &&
                      row.small.charAt(0).toLowerCase() + row.small.slice(1),
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </small>
              </div>
              <b>
                {row.hollow && (
                  <>
                    <span className="grind-session-page__ring">
                      <Drawn id={row.hollow} small />
                    </span>{" "}
                    {cutWords(row.hollow)}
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
              {review === "all" ? "Clear search" : "Clear filters"}
            </Button>
          }
        >
          {review === "pending" && !term.trim()
            ? "Every pair is done"
            : "No pairs match"}
        </Empty>
      )}
    </>
  );
}

function Side({
  event,
  review,
  quiet = false,
}: Parameters<SessionParts["Side"]>[0] & { quiet?: boolean }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  // Before the work: the hollows that wait, so the rings can be laid out.
  const waiting = new Map<string, number>();
  for (const item of event.status === "cancelled"
    ? []
    : [...event.reservations.filter((one) => !bookingOutcome(one))]) {
    if (item.hollow_id)
      waiting.set(item.hollow_id, (waiting.get(item.hollow_id) ?? 0) + 1);
  }
  const rings = [
    ...review.rings,
    ...[...waiting.keys()]
      .filter((id) => !review.rings.some(({ hollow }) => hollow === id))
      .map((hollow) => ({ hollow, entries: [], cycles: null })),
  ];
  if (!rings.length) return null;
  const toDo = [...waiting.values()].reduce((sum, one) => sum + one, 0);
  return (
    <section
      className="grind-session-page__rings"
      data-tour="grind-usage"
      data-ahead={!review.rings.length || undefined}
      aria-label="Rings"
    >
      <header>
        <h2>Rings</h2>
        <p>
          {review.rings.length
            ? [
                review.pairs === null ? "Pairs unknown" : pairs(review.pairs),
                review.cycles === null
                  ? "cycles unknown"
                  : cycles(review.cycles),
              ].join(", ")
            : `${pairs(toDo)} to do`}
        </p>
      </header>
      <ul>
        {rings.map((ring) => (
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
                  .concat(
                    ring.hollow && waiting.has(ring.hollow)
                      ? `${waiting.get(ring.hollow)} to do`
                      : [],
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
        Hollows
      </Link>
    </section>
  );
}
