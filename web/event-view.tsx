import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import {
  ArrowUpRight,
  CalendarDays,
  Clock3,
  Plus,
  ScanLine,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cycles, pairs, passes, WALK_IN } from "../src/copy";
import { OFFERS_LIVE } from "../src/core/offers";
import { hollowLabel } from "../src/hollows";
import { workEndsAt } from "../src/session-state";
import { sessionReview } from "../src/sharpening/work";
import { FactsRow, SessionHero, useChangeMotion } from "./brand";
import {
  ApiError,
  appHref,
  type EventRoster,
  embedded,
  profileQuery,
} from "./client";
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

type GrindActions = {
  onScan: () => void;
  onFind: () => void;
  scanning: boolean;
  reviewing: boolean;
};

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

export function SessionWork({
  event,
  grind,
  error,
  retry,
}: SessionProps & { grind?: GrindActions }) {
  const { guild, serverClock, operator } = useWorkspace();
  const history = useLocation({
    select: (l) => l.pathname === grindPaths.history,
  });
  const search = useSearch({ strict: false });
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const { roster, inline } = useWorkColumns();
  const filter = useReservationFilter(event);
  const navigate = useNavigate();
  // Pick a starting row once. Never retarget edits on a poll, reorder or filter.
  const [first, setFirst] = useState(() =>
    search.reservation || event.status === "cancelled"
      ? undefined
      : (filter.reservations[0]?.user_id ?? filter.walkIns[0]?.user_id),
  );
  const [pinned, setPinned] = useState(false);
  const visible =
    first &&
    (filter.reservations.some((r) => r.user_id === first) ||
      filter.walkIns.some((w) => w.user_id === first));
  const player =
    search.reservation ??
    (pinned || (inline && visible && !grind?.scanning) ? first : undefined);
  const pending = filter.reservations.find(
    (r) => !r.completed_at && r.user_id !== player,
  );
  const focus = useRef<"roster" | "editor" | null>(null);
  const returnTo = useRef<string | undefined>(undefined);
  const editor = useRef<HTMLDivElement>(null);
  function selectPlayer(id?: string) {
    if (busy) return;
    if (id === player && id && inline) {
      editor.current?.focus();
      return;
    }
    focus.current = id ? "editor" : "roster";
    if (!id) {
      returnTo.current = player;
      setFirst(undefined);
    }
    if (grind) {
      void navigate({
        to: "/apps/sharpening",
        search: scopedSearch(search, guild, {
          event: event.id,
          reservation: id,
        }),
        replace: true,
        resetScroll: false,
      });
      return;
    }
    void navigate({
      to: "/events/$eventId",
      params: { eventId: event.id },
      search: scopedSearch(search, guild, { reservation: id }),
      replace: true,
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
      (
        opener ??
        list?.querySelector<HTMLElement>("input[type=search]") ??
        list
      )?.focus();
    } else if (focus.current === "editor" && player) {
      focus.current = null;
      if (inline) editor.current?.focus();
    }
  }, [player, inline, roster]);
  const now = useSessionClock(
    [{ startsAt: event.startsAt, endsAt: workEndsAt(event) }],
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
      <ScanLine size={18} aria-hidden /> Open in Grind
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
      <SessionHero
        title={event.description}
        when={sessionWhen(event, now)}
        reviewed={review.reviewed}
        total={review.total}
        actions={
          <>
            {event.status === "cancelled" && <StatusBadge status="cancelled" />}
            {grind ? (
              canScan && (
                <>
                  <Button
                    variant="quiet"
                    onClick={grind.onFind}
                    disabled={busy || !!error}
                  >
                    <Plus size={18} aria-hidden /> {WALK_IN}
                  </Button>
                  <Button
                    variant="primary"
                    className="session-scan"
                    onClick={grind.onScan}
                    disabled={busy || !!error}
                  >
                    <ScanLine size={18} aria-hidden /> Scan label
                  </Button>
                </>
              )
            ) : (
              <>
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
                        })}
                      />
                    }
                  >
                    Sessions
                  </RowMenuItem>
                </PageActions>
                {canScan &&
                  (embedded ? (
                    <ExternalLink
                      className="button button--primary session-scan"
                      href={appHref(
                        `/apps/sharpening?guild=${encodeURIComponent(guild)}&event=${encodeURIComponent(event.id)}`,
                      )}
                    >
                      {scanButton}
                    </ExternalLink>
                  ) : (
                    <Link
                      className="button button--primary session-scan"
                      to="/apps/sharpening"
                      disabled={busy || !!error}
                      search={scopedSearch(search, guild, { event: event.id })}
                    >
                      {scanButton}
                    </Link>
                  ))}
              </>
            )}
          </>
        }
      />
      <div className="app-content session-work">
        <div className="session-work__columns">
          <section
            ref={roster}
            className="session-work__roster"
            aria-label="Skates"
            tabIndex={-1}
          >
            <h2 className="sr-only">Skates</h2>
            {OFFERS_LIVE && event.offers.sent > 0 && (
              <div className="muted">
                Offers: {event.offers.sent} sent, {event.offers.reserved}{" "}
                reserved, {event.offers.open} open
              </div>
            )}
            {error && <Failure error={error} retry={retry} />}
            <ReservationRows
              event={event}
              expanded={expanded}
              filter={filter}
              selected={player}
              inline={!!inline}
              busy={busy || !!error}
              onSelect={selectPlayer}
              onFind={canScan ? grind?.onFind : undefined}
            />
            <FactsRow items={facts} />
          </section>
          <div className="session-work__side">
            {player && inline !== undefined && !grind?.reviewing && (
              <div
                ref={editor}
                className="session-work__editor"
                tabIndex={inline ? -1 : undefined}
                onFocusCapture={() => setPinned(true)}
                onPointerDownCapture={() => setPinned(true)}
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
                  next={
                    pending ? () => selectPlayer(pending.user_id) : undefined
                  }
                />
              </div>
            )}
            <RingUsage review={review} event={event} />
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
  next,
}: SessionProps & {
  id: string;
  inline: boolean;
  close: () => void;
  setBusy: (busy: boolean) => void;
  next?: () => void;
}) {
  const { guild } = useWorkspace();
  const selected = event.reservations.find((r) => r.user_id === id);
  const walkIn = event.walkups.find((r) => r.user_id === id);
  const lookup = profileQuery(guild, id);
  const revision = [
    selected?.slot,
    selected?.completed_at,
    selected?.outcome,
    selected?.actual_hollow_id,
    selected?.actual_cycles_per_blade,
    selected?.actual_pairs,
  ].join(":");
  const active = !!selected && !walkIn && event.status !== "cancelled";
  const profile = useQuery({
    ...lookup,
    queryKey: [...lookup.queryKey, "reservation", event.id, revision],
    enabled: active,
    gcTime: 0,
    staleTime: 0,
  });
  // A live roster change can affect the skater or consume cycles on their
  // ring. Unchanged polls keep the same object and need no extra profile read.
  const before = useRef({ event, revision });
  const refreshProfile = profile.refetch;
  useEffect(() => {
    if (
      active &&
      before.current.event !== event &&
      before.current.revision === revision
    )
      void refreshProfile({ cancelRefetch: false });
    before.current = { event, revision };
  }, [event, revision, active, refreshProfile]);
  if (walkIn)
    return (
      <WalkInReceipt
        event={event}
        work={walkIn}
        inline={inline}
        onClose={close}
      />
    );
  const context = profile.data;
  const booking = context?.profile.reservations.find(
    (r) =>
      r.session_id === event.id && r.slot === selected?.slot && !r.cancelled,
  );
  const authorized =
    selected &&
    booking &&
    context?.operator &&
    context.guildId === guild &&
    context.profile.discord_id === id;
  const confirmed =
    authorized &&
    booking.completed_at === selected.completed_at &&
    booking.outcome === selected.outcome &&
    booking.actual_hollow_id === selected.actual_hollow_id &&
    booking.actual_cycles_per_blade === selected.actual_cycles_per_blade &&
    booking.actual_pairs === selected.actual_pairs;
  function refresh() {
    retry();
    void refreshProfile();
  }
  if (confirmed && canRetainWork(profile.error) && event.status !== "cancelled")
    return (
      <PlayerWorkSheet
        key={revision}
        context={context}
        target={{ kind: "event", id: event.id }}
        eventName={event.description}
        onClose={close}
        onSaved={(message) => toast(message)}
        session={{
          inline,
          next,
          close,
          setBusy,
          qualifier: skateQualifier(event, selected),
          error:
            error ||
            profile.error ||
            (booking.hollow_id !== selected.hollow_id
              ? new Error("This reservation changed.")
              : null),
          retry: refresh,
        }}
      />
    );
  const title = selected?.name || "Reservation";
  return (
    <WorkPane inline={inline} title={title} heading={title} onClose={close}>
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
}: {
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
    <section className="ring-usage" aria-label="Ring usage">
      <header className="session-work__heading">
        <h2>Ring usage</h2>
        <span className="muted" ref={ref}>
          {review.cycles === null ? "Usage unknown" : cycles(review.cycles)}
        </span>
      </header>
      {review.rings.map((ring) => (
        <section key={ring.hollow} className="ring-usage__group">
          <header className="session-work__heading">
            <h3>{ring.hollow ? hollowLabel(ring.hollow) : "Unknown hollow"}</h3>
            {ring.cycles !== null && <strong>{cycles(ring.cycles)}</strong>}
          </header>
          <dl>
            {ring.entries.map((work) => (
              <div key={work.user_id}>
                <dt>
                  {work.name}
                  {names.indexOf(work.name) !== names.lastIndexOf(work.name) &&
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
      ))}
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

function WalkInReceipt({
  event,
  work,
  onClose,
  inline,
}: {
  event: EventRoster;
  inline: boolean;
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
      <div className="work-context">
        <strong>{event.description}</strong>
        {work.created_at && (
          <span>Recorded {when(work.created_at / 1000, event.timeZone)}</span>
        )}
        {event.status === "cancelled" && <StatusBadge status="cancelled" />}
      </div>
      <WorkFacts
        actual={work.hollow_id}
        passes={work.passes_per_blade}
        usage={work.cycles}
      />
    </WorkPane>
  );
}
