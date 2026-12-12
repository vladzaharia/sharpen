import { useQuery } from "@tanstack/react-query";
import {
  Link,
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
  Search,
} from "lucide-react";
import { useState } from "react";
import { cycles, pairs, passes, passesPerBlade, WALK_IN } from "../src/copy";
import { OFFERS_LIVE } from "../src/core/offers";
import { HOLLOW_CATALOG, hollowLabel } from "../src/hollows";
import { WORK_GRACE_SECONDS, workEndsAt } from "../src/session-state";
import { sessionReview } from "../src/sharpening/work";
import { DEFAULT_TIMEZONE } from "../src/zones";
import { gameDay, SessionHero, useChangeMotion } from "./brand";
import {
  ApiError,
  appHref,
  type EventRoster,
  embedded,
  profileQuery,
} from "./client";
import { ReservationRows, useEventRoster } from "./event-reservations";
import { PageActions } from "./list";
import { PlayerWorkSheet } from "./player";
import { RowMenuItem } from "./row-menu";
import { useSessionClock } from "./session-clock";
import { WorkStyles } from "./sharpening";
import { clock } from "./team/format";
import {
  Button,
  Failure,
  HollowValue,
  Notice,
  PageHeading,
  Pending,
  Sheet,
  StatusBadge,
  toast,
  when,
} from "./ui";
import { ExternalLink, scopedSearch, useWorkspace } from "./workspace";

export function EventView() {
  const { eventId } = useParams({ from: "/events/$eventId" });
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const query = useEventRoster(guild, eventId);
  if (!query.isError && query.data)
    return <SessionWork key={query.data.id} event={query.data} />;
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
              to="/sessions"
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

function sessionWhen(event: EventRoster, now: number) {
  const zone = event.timeZone ?? DEFAULT_TIMEZONE;
  const time = (at: number) => clock(at, zone).replace(":00", "");
  const start = time(event.startsAt);
  const day = gameDay(event.startsAt, now, zone);
  if (!event.capacity || !event.slotMinutes) return `${day} · ${start}`;
  const end = time(workEndsAt(event) - WORK_GRACE_SECONDS);
  const from = start.slice(-2) === end.slice(-2) ? start.slice(0, -3) : start;
  return `${day} · ${from}–${end}`;
}

type GrindActions = {
  onScan: () => void;
  onFind: () => void;
  onWalkIn: () => void;
};

function SkateActions({
  onScan,
  onFind,
}: Pick<GrindActions, "onScan" | "onFind">) {
  return (
    <div className="skate-actions">
      <Button variant="primary" onClick={onScan}>
        <ScanLine size={18} aria-hidden /> Scan label
      </Button>
      <Button onClick={onFind}>
        <Search size={18} aria-hidden /> Find player
      </Button>
    </div>
  );
}

export function SessionWork({
  event,
  grind,
}: {
  event: EventRoster;
  grind?: GrindActions;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const [expanded, setExpanded] = useState(false);
  const navigate = useNavigate();
  const selected = event.reservations.find(
    (r) => r.user_id === search.reservation,
  );
  const walkIn = event.walkups.find((r) => r.user_id === search.reservation);
  const player = selected?.user_id;
  function selectPlayer(id?: string) {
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
  const lookup = profileQuery(guild, player);
  const profile = useQuery({
    ...lookup,
    // A live completion or correction must also refresh an open booking.
    queryKey: [
      ...lookup.queryKey,
      "reservation",
      event.id,
      [
        selected?.slot,
        selected?.hollow_id,
        selected?.completed_at,
        selected?.outcome,
        selected?.actual_hollow_id,
        selected?.actual_cycles_per_blade,
        selected?.actual_pairs,
      ].join(":"),
    ],
    enabled: Boolean(player) && event.status !== "cancelled",
    gcTime: 0,
  });
  const confirmed =
    profile.data?.profile.discord_id === player &&
    profile.data?.profile.reservations.some(
      (r) =>
        r.session_id === event.id && r.slot === selected?.slot && !r.cancelled,
    );
  const now = useSessionClock([
    { startsAt: event.startsAt, endsAt: workEndsAt(event) },
  ]);
  const review = sessionReview(event);
  const scanButton = (
    <>
      <ScanLine size={18} aria-hidden /> Scan in Grind
    </>
  );
  const canScan =
    event.workOpen &&
    event.status !== "cancelled" &&
    (!event.capacity || now < workEndsAt(event));
  const facts = [];
  if (event.capacity)
    facts.push({
      icon: CalendarDays,
      text: `${event.reservations.length} of ${event.capacity} booked`,
    });
  if (event.slotMinutes)
    facts.push({ icon: Clock3, text: `${event.slotMinutes} min slots` });
  return (
    <>
      <WorkStyles />
      <SessionHero
        title={event.description}
        when={sessionWhen(event, now)}
        reviewed={review.reviewed}
        total={review.total}
        facts={facts}
      />
      <div className="app-content session-work">
        <div className="session-work__columns">
          <section className="session-work__roster" aria-label="Skates">
            <header className="session-work__heading">
              <h2>Skates</h2>
              {event.status === "cancelled" && (
                <StatusBadge status="cancelled" />
              )}
              {grind ? (
                canScan && (
                  <Button variant="quiet" onClick={grind.onWalkIn}>
                    <Plus size={18} aria-hidden /> {WALK_IN}
                  </Button>
                )
              ) : (
                <div className="actions">
                  <PageActions
                    primary={
                      canScan &&
                      (embedded ? (
                        <ExternalLink
                          className="button button--primary"
                          href={appHref(
                            `/apps/sharpening?guild=${encodeURIComponent(guild)}&event=${encodeURIComponent(event.id)}`,
                          )}
                        >
                          {scanButton}
                        </ExternalLink>
                      ) : (
                        <Link
                          className="button button--primary"
                          to="/apps/sharpening"
                          search={scopedSearch(search, guild, {
                            event: event.id,
                          })}
                        >
                          {scanButton}
                        </Link>
                      ))
                    }
                  >
                    {event.reservations.length > 0 && (
                      <RowMenuItem onClick={() => setExpanded(!expanded)}>
                        {expanded ? "Hide slot times" : "Show slot times"}
                      </RowMenuItem>
                    )}
                    <RowMenuItem
                      render={
                        <Link
                          to="/sessions"
                          search={scopedSearch(search, guild, {
                            session: event.id,
                          })}
                        />
                      }
                    >
                      Sessions
                    </RowMenuItem>
                  </PageActions>
                </div>
              )}
            </header>
            {OFFERS_LIVE && event.offers.sent > 0 && (
              <div className="muted">
                Offers: {event.offers.sent} sent, {event.offers.reserved}{" "}
                reserved, {event.offers.open} open
              </div>
            )}
            {grind && canScan && <SkateActions {...grind} />}
            <ReservationRows
              event={event}
              expanded={expanded}
              filters={!grind}
              onSelect={selectPlayer}
            />
          </section>
          <RingUsage review={review} />
        </div>
      </div>
      {walkIn ? (
        <WalkInReceipt
          work={walkIn}
          event={event}
          onClose={() => selectPlayer()}
        />
      ) : (
        search.reservation &&
        (player &&
        profile.data &&
        !profile.isError &&
        confirmed &&
        event.status !== "cancelled" ? (
          <PlayerWorkSheet
            key={player}
            context={profile.data}
            target={{ kind: "event", id: event.id }}
            eventName={event.description}
            onClose={() => selectPlayer()}
            onSaved={(msg) => {
              toast(msg);
              selectPlayer();
            }}
          />
        ) : (
          <Sheet
            title={selected?.name || "Reservation"}
            onClose={() => selectPlayer()}
          >
            {event.status === "cancelled" ? (
              <Notice>Session cancelled.</Notice>
            ) : !player ? (
              <Notice>This work is no longer available.</Notice>
            ) : profile.error ? (
              <Failure
                error={profile.error}
                retry={() => void profile.refetch()}
              />
            ) : profile.data && !profile.isFetching ? (
              <Notice>This reservation is no longer available.</Notice>
            ) : (
              <Pending />
            )}
          </Sheet>
        ))
      )}
    </>
  );
}

function RingUsage({ review }: { review: ReturnType<typeof sessionReview> }) {
  const { guild } = useWorkspace();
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
                  {work.number &&
                    names.indexOf(work.name) !== names.lastIndexOf(work.name) &&
                    ` #${work.number}`}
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
          to="/hollows"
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
}: {
  event: EventRoster;
  work: EventRoster["walkups"][number];
  onClose: () => void;
}) {
  const title = [work.number && `Jersey ${work.number}`, work.name]
    .filter(Boolean)
    .join(" · ");
  return (
    <Sheet title={title} onClose={onClose}>
      <div className="record-list">
        <div className="record">
          <span className="record-label">
            <strong>{event.description}</strong>
            <span>{when(event.startsAt, event.timeZone)}</span>
          </span>
          {event.status === "cancelled" && <StatusBadge status="cancelled" />}
        </div>
        <div className="record">
          <span className="record-label">
            <strong>{WALK_IN}</strong>
            {work.created_at && (
              <span>
                Recorded {when(work.created_at / 1000, event.timeZone)}
              </span>
            )}
          </span>
          <StatusBadge status="sharpened" />
        </div>
        <div className="record">
          <HollowValue id={work.hollow_id} catalog={HOLLOW_CATALOG} />
          {work.passes_per_blade ? (
            <span>{passesPerBlade(work.passes_per_blade)}</span>
          ) : null}
          {work.cycles > 0 && (
            <span className="muted">{cycles(work.cycles)}</span>
          )}
        </div>
      </div>
    </Sheet>
  );
}
