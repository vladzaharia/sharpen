import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { ArrowUpRight, CalendarDays, Clock3 } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { buttonClass } from "../packages/ui/src/buttons";
import { cycles, pairs, passes, SHARPENER_NOTE, WALK_IN } from "../src/copy";
import { OFFERS_LIVE } from "../src/core/offers";
import { HOLLOW_CATALOG, hollowLabel } from "../src/hollows";
import {
  reservationArrival,
  WORK_GRACE_SECONDS,
  workEndsAt,
} from "../src/session-state";
import {
  bookedWork,
  bookingOutcome,
  sessionReview,
} from "../src/sharpening/work";
import {
  BenchHeader,
  type GrindActions,
  RosterHeading,
} from "./apps/sharpening/bench";
import { useWorkProfile } from "./apps/sharpening/player-query";
import {
  GrindPlans,
  RosterTours,
  SelectedTours,
} from "./apps/sharpening/work-tours";
import { FactsRow, SessionHero, useChangeMotion } from "./brand";
import { ApiError, appHref, type EventRoster, embedded } from "./client";
import {
  canRetainWork,
  ReservationRows,
  skateQualifier,
  useEventRoster,
  useReservationFilter,
} from "./event-reservations";
import { PageActions } from "./list";
import { PlayerWorkSheet } from "./player";
import { grindPaths, isGrindPath } from "./routes";
import { RowMenuItem } from "./row-menu";
import { sessionWhen, useSessionClock } from "./session-clock";
import { WorkFacts, WorkPane, WorkPlayer, WorkStyles } from "./sharpening";
import {
  Button,
  Failure,
  Notice,
  PageHeading,
  Pending,
  RingImage,
  StatusBadge,
  toast,
  when,
} from "./ui";
import { ExternalLink, scopedSearch, useWorkspace } from "./workspace";

export function EventView() {
  const { eventId } = useParams({ from: "/events/$eventId" });
  return <Session eventId={eventId} />;
}
export function Session({ eventId }: { eventId: string }) {
  const grind = useLocation({ select: (l) => isGrindPath(l.pathname) });
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const query = useEventRoster(guild, eventId);
  if (query.data && canRetainWork(query.error))
    return (
      <SessionWork
        key={`${guild}:${query.data.id}`}
        event={query.data}
        error={query.error}
        retry={() => void query.refetch()}
      />
    );
  if (query.isPending)
    return (
      <div className="app-content">
        <Pending page />
      </div>
    );
  const missing =
    query.error instanceof ApiError && [400, 404].includes(query.error.status);
  return (
    <div className="app-content">
      <PageHeading title="Session" />
      <Failure
        error={query.error as Error}
        retry={() => void query.refetch()}
        action={
          missing ? (
            <Link
              className="button"
              to={grind ? grindPaths.history : "/sessions"}
              search={scopedSearch(search, guild)}
            >
              Sessions
            </Link>
          ) : undefined
        }
      />
    </div>
  );
}

declare module "@tanstack/react-router" {
  interface HistoryState {
    workPlayer?: string;
  }
}

/** CSS owns the breakpoint, including when text zoom leaves less room. */
function useWorkColumns() {
  const roster = useRef<HTMLElement>(null);
  const [inline, setInline] = useState<boolean>();
  useLayoutEffect(() => {
    const node = roster.current;
    if (!node) return;
    const measure = () => {
      if (node.clientWidth)
        setInline(
          getComputedStyle(node).getPropertyValue("--work-inline").trim() ===
            "1",
        );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    measure();
    return () => observer.disconnect();
  }, []);
  return { roster, inline };
}

type SessionProps = {
  event: EventRoster;
  error: Error | null;
  retry: () => void;
};

/** What a page draws in its own hand; choosing a pair stays the same. */
export type SessionParts = {
  Head: (props: {
    event: EventRoster;
    now: number;
    open?: ReactNode;
  }) => ReactNode;
  Roster: (props: {
    event: EventRoster;
    filter: ReturnType<typeof useReservationFilter>;
    selected?: string;
    busy: boolean;
    canScan: boolean;
    onSelect: (id: string) => void;
  }) => ReactNode;
  Side: (props: { review: ReturnType<typeof sessionReview> }) => ReactNode;
};

export function SessionWork({
  event,
  grind,
  error,
  retry,
  page,
}: SessionProps & { grind?: GrindActions; page?: SessionParts }) {
  const { guild, serverClock, operator } = useWorkspace();
  const history = useLocation({
    select: (l) => l.pathname === grindPaths.history,
  });
  const search = useSearch({ strict: false });
  const router = useRouter();
  const ownEntry = useLocation({
    select: (l) => l.state.workPlayer === event.id,
  });
  const usage = useRef<HTMLElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const { roster, inline } = useWorkColumns();
  const filter = useReservationFilter(event);
  const navigate = useNavigate();
  // A selection is explicit. Filtering or a poll must not open another person's work.
  const player = search.reservation;
  const pending = filter.reservations.find(
    (r) => !r.completed_at && r.user_id !== player,
  );
  const focus = useRef<"roster" | "editor" | null>(null);
  const returnTo = useRef<string | undefined>(undefined);
  const editor = useRef<HTMLDivElement>(null);
  // A player disappearing and a replacement arriving in the same poll must
  // not transfer a draft, even if both entries have the same display name.
  const booking = event.reservations.find((item) => item.user_id === player);
  const walkIn = event.walkups.find((item) => item.user_id === player);
  const unsharpened = event.walkIns.some((item) => item.user_id === player);
  const identity = booking
    ? `slot:${booking.slot}`
    : unsharpened
      ? "walk-in"
      : walkIn
        ? `walk-in:${walkIn.created_at}`
        : undefined;
  const previous = useRef<{ player?: string; identity?: string }>({});
  const removed = Boolean(
    player &&
      previous.current.player === player &&
      previous.current.identity &&
      previous.current.identity !== identity &&
      // Settling or undoing a Walk-in keeps the same person's work open.
      !(
        identity?.startsWith("walk-in") &&
        [identity, previous.current.identity].includes("walk-in")
      ),
  );
  useLayoutEffect(() => {
    if (removed) {
      if (busy || focus.current === "roster") return;
      toast("This work is no longer available.", "neutral");
      focus.current = "roster";
      returnTo.current = undefined;
      if (ownEntry) router.history.back();
      else
        void navigate({
          to: ".",
          search: scopedSearch(
            search,
            guild,
            grind || history ? { event: event.id } : { range: search.range },
          ),
          replace: true,
          resetScroll: false,
        });
      return;
    }
    if (!player && previous.current.player && !focus.current) {
      focus.current = "roster";
      returnTo.current = previous.current.player;
    }
    previous.current = { player, identity };
  }, [
    removed,
    grind,
    history,
    busy,
    player,
    identity,
    ownEntry,
    router,
    navigate,
    search,
    guild,
    event.id,
  ]);
  function selectPlayer(id?: string) {
    if (busy) return;
    if (id === player && id && inline) {
      editor.current?.focus();
      return;
    }
    focus.current = id ? "editor" : "roster";
    if (!id) {
      returnTo.current = player;
      if (ownEntry) {
        router.history.back();
        return;
      }
    }
    void navigate({
      to: ".",
      search: scopedSearch(search, guild, {
        ...(grind || history ? { event: event.id } : { range: search.range }),
        reservation: id,
      }),
      state: id && (!player || ownEntry) ? { workPlayer: event.id } : {},
      replace: !!player || !id,
      resetScroll: false,
    });
  }
  useLayoutEffect(() => {
    if (!focus.current) return;
    if (focus.current === "roster" && !player) {
      focus.current = null;
      const list = roster.current;
      const opener = list?.querySelector<HTMLElement>(
        `[data-player="${CSS.escape(returnTo.current ?? "")}"]`,
      );
      const target =
        opener ??
        list?.querySelector<HTMLElement>("input[type=search]") ??
        list;
      // The drawer releases its focus trap and restores the original opener
      // after unmount. Next player and a removed booking need a new target.
      queueMicrotask(() => {
        if (target?.isConnected) target.focus();
      });
    } else if (focus.current === "editor" && player) {
      focus.current = null;
      if (inline) editor.current?.focus();
    }
  }, [player, inline, roster]);
  const now = useSessionClock(
    [
      {
        startsAt: event.startsAt,
        endsAt: workEndsAt(event) - WORK_GRACE_SECONDS,
      },
      { startsAt: workEndsAt(event) },
    ],
    event.timeZone,
    serverClock,
  );
  const review = sessionReview(event);
  const canScan =
    operator &&
    event.workOpen &&
    event.status !== "cancelled" &&
    (!event.capacity || now < workEndsAt(event));
  const scanButton = (
    <>
      Open in Grind <ArrowUpRight size={18} aria-hidden />
    </>
  );
  const facts = [];
  if (event.capacity)
    facts.push({
      icon: CalendarDays,
      text: `${event.reservations.length} of ${event.capacity} booked`,
    });
  if (event.slotMinutes)
    facts.push({ icon: Clock3, text: `${event.slotMinutes} min slots` });
  const close = () => selectPlayer();
  return (
    <>
      <WorkStyles />
      {(grind || history) &&
        !player &&
        !grind?.scanning &&
        (operator && !error && !busy ? (
          <RosterTours
            event={event}
            filter={filter}
            canScan={canScan}
            bench={!!grind}
          />
        ) : (
          <GrindPlans />
        ))}
      {grind ? (
        <BenchHeader
          event={event}
          now={now}
          actions={grind}
          review={review}
          blocked={!canScan || busy || !!error}
          onUsage={() => {
            usage.current?.focus({ preventScroll: true });
            usage.current?.scrollIntoView({ block: "start" });
          }}
        />
      ) : page ? (
        <page.Head
          event={event}
          now={now}
          open={
            canScan &&
            !error && (
              <Link
                className={buttonClass({ variant: "primary" })}
                to="/apps/sharpening"
                disabled={busy}
                search={scopedSearch(search, guild, { event: event.id })}
              >
                Open session
              </Link>
            )
          }
        />
      ) : (
        <SessionHero
          title={event.description}
          when={sessionWhen(event, now)}
          reviewed={review.reviewed}
          total={review.total}
          actions={
            <>
              {event.status === "cancelled" && (
                <StatusBadge status="cancelled" />
              )}
              <PageActions>
                {event.reservations.length > 0 && (
                  <RowMenuItem onClick={() => setExpanded(!expanded)}>
                    {expanded ? "Hide slot times" : "Show slot times"}
                  </RowMenuItem>
                )}
                <RowMenuItem
                  render={
                    <Link
                      to={history ? grindPaths.history : "/sessions"}
                      search={scopedSearch(search, guild, {
                        session: event.id,
                        range: search.range,
                      })}
                    />
                  }
                >
                  Sessions
                </RowMenuItem>
              </PageActions>
              {canScan &&
                !error &&
                (embedded ? (
                  <ExternalLink
                    className="button session-grind"
                    href={appHref(
                      `/apps/sharpening?guild=${encodeURIComponent(guild)}&event=${encodeURIComponent(event.id)}`,
                    )}
                  >
                    {scanButton}
                  </ExternalLink>
                ) : (
                  <Link
                    className="button session-grind"
                    to="/apps/sharpening"
                    disabled={busy || !!error}
                    search={scopedSearch(search, guild, { event: event.id })}
                  >
                    {scanButton}
                  </Link>
                ))}
            </>
          }
        />
      )}
      <div
        className={
          page ? "session-work grind-session-page" : "app-content session-work"
        }
      >
        <div className="session-work__columns">
          <section
            ref={roster}
            className="session-work__roster"
            data-tour={grind || history ? "grind-reviewed-filter" : undefined}
            data-tour-control={
              page
                ? ".grind-session-page__bar .ui-slab__option:last-child"
                : ".filter-bar .segmented button:last-child"
            }
            aria-label="Skates"
            tabIndex={-1}
          >
            {grind ? (
              <RosterHeading review={review} />
            ) : (
              <h2 className="sr-only">Skates</h2>
            )}
            {OFFERS_LIVE && event.offers.sent > 0 && (
              <div className="muted">
                Offers: {event.offers.sent} sent, {event.offers.reserved}{" "}
                reserved, {event.offers.open} open
              </div>
            )}
            {error && <Failure error={error} retry={retry} />}
            {page ? (
              <page.Roster
                event={event}
                filter={filter}
                selected={player}
                busy={busy || !!error}
                canScan={canScan}
                onSelect={selectPlayer}
              />
            ) : (
              <ReservationRows
                event={event}
                expanded={expanded}
                bench={!!grind && canScan}
                reviewTour={!!grind || history}
                filter={filter}
                selected={player}
                inline={!!inline}
                busy={busy || !!error}
                onSelect={selectPlayer}
                onFind={canScan ? grind?.onFind : undefined}
                emptyAction={
                  canScan && grind ? (
                    <Link
                      className="button"
                      to={grindPaths.walkIn}
                      data-tour="grind-empty-walk"
                      disabled={busy || !!error}
                      search={scopedSearch(search, guild, { event: event.id })}
                    >
                      {WALK_IN}
                    </Link>
                  ) : undefined
                }
              />
            )}
            {!grind && !page && <FactsRow items={facts} />}
          </section>
          <div className="session-work__side">
            {player &&
              !removed &&
              inline !== undefined &&
              !grind?.reviewing && (
                <div
                  ref={editor}
                  className="session-work__editor"
                  tabIndex={inline ? -1 : undefined}
                >
                  <SessionPlayer
                    key={player}
                    event={event}
                    error={error}
                    retry={retry}
                    id={player}
                    inline={inline || !!grind?.scanning}
                    close={close}
                    setBusy={setBusy}
                    filtered={
                      Boolean(filter.term.trim()) || filter.review !== "all"
                    }
                    next={
                      pending ? () => selectPlayer(pending.user_id) : undefined
                    }
                  />
                </div>
              )}
            {page ? (
              <page.Side review={review} />
            ) : (
              <RingUsage review={review} event={event} anchor={usage} />
            )}
          </div>
        </div>
      </div>
    </>
  );
}

function SessionPlayer({
  event,
  error,
  retry,
  id,
  inline,
  close,
  setBusy,
  filtered,
  next,
}: SessionProps & {
  id: string;
  inline: boolean;
  close: () => void;
  setBusy: (busy: boolean) => void;
  filtered: boolean;
  next?: () => void;
}) {
  const { guild } = useWorkspace();
  const {
    selected,
    walkIn,
    revision,
    profile,
    booking,
    authorized,
    confirmed,
    changed,
  } = useWorkProfile(guild, id, event, true);
  if (walkIn)
    return (
      <WalkInReceipt
        event={event}
        work={walkIn}
        blocked={!!error}
        inline={inline}
        onClose={close}
      />
    );
  const unsharpened = event.walkIns.find((item) => item.user_id === id);
  if (unsharpened)
    return (
      <UnsharpenedWalkIn
        event={event}
        work={unsharpened}
        inline={inline}
        onClose={close}
      />
    );
  const context = profile.data;
  function refresh() {
    retry();
    void profile.refetch();
  }
  if (
    context &&
    selected &&
    booking &&
    authorized &&
    confirmed &&
    canRetainWork(profile.error) &&
    event.status !== "cancelled"
  )
    return (
      <PlayerWorkSheet
        key={revision}
        context={context}
        target={{ kind: "event", id: event.id }}
        eventName={event.description}
        onClose={close}
        onSaved={(message) =>
          toast(message, message === "Not sharpened." ? "neutral" : "success")
        }
        session={{
          inline,
          filtered,
          arrival: reservationArrival(
            event.startsAt,
            { slot: selected.slot, hollow_change: selected.hollow_change },
            event.slotMinutes,
          ),
          next,
          close,
          setBusy,
          qualifier: skateQualifier(event, selected),
          error: error || profile.error || changed,
          retry: refresh,
        }}
      />
    );
  const title = selected?.name || "Reservation";
  const outcome = selected && bookingOutcome(selected);
  if (event.status === "cancelled" && selected && outcome) {
    const recorded = bookedWork(selected);
    return (
      <WorkPane
        inline={inline}
        title={title}
        heading="Work receipt"
        onClose={close}
        footer={<Button onClick={close}>Done</Button>}
        player={
          <WorkPlayer
            name={selected.name}
            number={selected.number}
            detail={`Slot ${selected.slot + 1}`}
            outcome={outcome}
            prominent
          />
        }
      >
        <SelectedTours
          event={event.id}
          player={selected.user_id}
          completed={selected.completed_at}
          slot={selected.slot}
          review="cancelled"
          blocked={!!error}
        />
        <div className="work-context">
          <strong>{event.description}</strong>
          <StatusBadge status="cancelled" />
        </div>
        <WorkFacts
          booked={selected.hollow_id}
          actual={selected.actual_hollow_id}
          passes={outcome === "sharpened" ? recorded.passes : undefined}
          pairs={recorded.pairs}
          usage={outcome === "sharpened" ? recorded.cycles : 0}
        />
      </WorkPane>
    );
  }
  return (
    <WorkPane inline={inline} title={title} heading={title} onClose={close}>
      {(event.status === "cancelled" ||
        !selected ||
        profile.error ||
        (profile.data && !profile.isFetching)) && (
        <SelectedTours event={event.id} player={id} blocked />
      )}
      {event.status === "cancelled" ? (
        <Notice>Session cancelled.</Notice>
      ) : !selected ? (
        <Notice>This work is no longer available.</Notice>
      ) : profile.error ? (
        <Failure error={profile.error} retry={refresh} />
      ) : profile.data && !profile.isFetching ? (
        <Failure
          error={new Error("This reservation is no longer available.")}
          retry={refresh}
        />
      ) : (
        <Pending />
      )}
    </WorkPane>
  );
}

function RingUsage({
  review,
  event,
  anchor,
}: {
  anchor: React.Ref<HTMLElement>;
  review: ReturnType<typeof sessionReview>;
  event: EventRoster;
}) {
  const { guild } = useWorkspace();
  const grind = useLocation({ select: (l) => isGrindPath(l.pathname) });
  const search = useSearch({ strict: false });
  const ref = useChangeMotion<HTMLSpanElement>(
    review.cycles ?? "unknown",
    "count",
  );
  const names = review.rings.flatMap((ring) =>
    ring.entries.map((work) => work.name),
  );
  return (
    <section
      ref={anchor}
      tabIndex={-1}
      className="ring-usage"
      data-tour={grind ? "grind-usage" : undefined}
      aria-label="Ring usage"
    >
      <header className="session-work__heading">
        <h2>Ring usage</h2>
        <span className="muted" ref={ref}>
          {review.cycles === null ? "Usage unknown" : cycles(review.cycles)}
        </span>
      </header>
      {review.rings.map((ring) => {
        const image =
          grind && HOLLOW_CATALOG.find((item) => item.id === ring.hollow);
        return (
          <section key={ring.hollow} className="ring-usage__group">
            <header className="session-work__heading">
              <h3>
                {image && <RingImage ring={image} size={32} />}
                {ring.hollow ? hollowLabel(ring.hollow) : "Unknown hollow"}
              </h3>
              {ring.cycles !== null && <strong>{cycles(ring.cycles)}</strong>}
            </header>
            <dl>
              {ring.entries.map((work) => (
                <div key={work.user_id}>
                  <dt>
                    {work.name}
                    {names.indexOf(work.name) !==
                      names.lastIndexOf(work.name) &&
                      ` ${[
                        work.number && `#${work.number}`,
                        skateQualifier(event, work),
                      ]
                        .filter(Boolean)
                        .join(" · ")}`}
                  </dt>
                  <dd>
                    {[
                      work.pairs && work.pairs > 1 && pairs(work.pairs),
                      work.passes !== null && passes(work.passes),
                      work.cycles !== null
                        ? cycles(work.cycles)
                        : "Usage unknown",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        );
      })}
      <footer>
        <span className="muted">
          {review.pairs === null ? "Pairs unknown" : pairs(review.pairs)}
        </span>
        <Link
          className="button button--quiet"
          to={grind ? grindPaths.hollows : "/hollows"}
          search={scopedSearch(search, guild)}
        >
          All hollows <ArrowUpRight size={18} aria-hidden />
        </Link>
      </footer>
    </section>
  );
}

/** A Walk-in still waiting, or not sharpened. */
function UnsharpenedWalkIn({
  event,
  work,
  onClose,
  inline,
}: {
  event: EventRoster;
  inline: boolean;
  work: EventRoster["walkIns"][number];
  onClose: () => void;
}) {
  return (
    <WorkPane
      inline={inline}
      title={[work.number && `Jersey ${work.number}`, work.name]
        .filter(Boolean)
        .join(" · ")}
      heading={WALK_IN}
      onClose={onClose}
      footer={<Button onClick={onClose}>Done</Button>}
      player={
        <WorkPlayer
          name={work.name}
          number={work.number}
          detail={skateQualifier(event, work)}
          outcome={bookingOutcome(work)}
          prominent
        />
      }
    >
      <SelectedTours event={event.id} player={work.user_id} blocked />
      <dl className="work-facts">
        <div>
          <dt>Hollow</dt>
          <dd>{hollowLabel(work.hollow_id)}</dd>
        </div>
        {work.note && (
          <div>
            <dt>{SHARPENER_NOTE}</dt>
            <dd>{work.note}</dd>
          </div>
        )}
      </dl>
    </WorkPane>
  );
}

function WalkInReceipt({
  blocked,
  event,
  work,
  onClose,
  inline,
}: {
  event: EventRoster;
  inline: boolean;
  blocked: boolean;
  work: EventRoster["walkups"][number];
  onClose: () => void;
}) {
  const title = [work.number && `Jersey ${work.number}`, work.name]
    .filter(Boolean)
    .join(" · ");
  return (
    <WorkPane
      inline={inline}
      title={title}
      heading="Work receipt"
      onClose={onClose}
      footer={<Button onClick={onClose}>Done</Button>}
      player={
        <WorkPlayer
          name={work.name}
          number={work.number}
          detail={skateQualifier(event, work)}
          outcome="sharpened"
          prominent
        />
      }
    >
      <SelectedTours
        event={event.id}
        player={work.user_id}
        completed={work.created_at}
        review="walk"
        blocked={blocked}
      />
      <div className="work-context">
        <strong>{event.description}</strong>
        {work.created_at && (
          <span>Recorded {when(work.created_at / 1000, event.timeZone)}</span>
        )}
        {event.status === "cancelled" && <StatusBadge status="cancelled" />}
      </div>
      <WorkFacts
        actual={work.hollow_id}
        walkIn
        passes={work.passes_per_blade}
        usage={work.cycles}
      />
    </WorkPane>
  );
}
