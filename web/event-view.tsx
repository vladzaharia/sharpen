import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { type ReactNode, type Ref, useLayoutEffect, useRef } from "react";
import { Empty } from "../packages/ui/src";
import { buttonClass } from "../packages/ui/src/buttons";
import { GO_TO_BENCH } from "../src/copy";
import { WORK_GRACE_SECONDS, workEndsAt } from "../src/session-state";
import { sessionReview } from "../src/sharpening/work";
import { SessionPage } from "./apps/sharpening/session-page";
import { GrindPlans, RosterTours } from "./apps/sharpening/work-tours";
import type { EventRoster } from "./client";
import { useReservationFilter } from "./event-reservations";
import { grindPaths } from "./routes";
import { useSessionClock } from "./session-clock";
import { type Leaving, Task } from "./shell/side";
import { Failure, toast } from "./ui";
import { scopedSearch, useWorkspace } from "./workspace";

export function EventView() {
  const { eventId } = useParams({ from: "/events/$eventId" });
  return <SessionPage eventId={eventId} quiet />;
}

declare module "@tanstack/react-router" {
  interface HistoryState {
    workPlayer?: string;
  }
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
  Side: (props: {
    event: EventRoster;
    review: ReturnType<typeof sessionReview>;
  }) => ReactNode;
  /** The pair that is open: to be sharpened, or its receipt. */
  Player: (props: PairProps) => ReactNode;
};
export type PairProps = {
  event: EventRoster;
  player: string;
  leaving: Ref<Leaving>;
  name: string;
  close: () => void;
  /** While it takes the pair off the list, its going is no surprise. */
  settle: (on: boolean) => void;
  error: Error | null;
  retry: () => void;
};

export function SessionWork({
  event,
  error,
  retry,
  page,
  quiet,
}: SessionProps & {
  page: SessionParts;
  /** Front Office's volume. */
  quiet: boolean;
}) {
  const { guild, serverClock, operator } = useWorkspace();
  const history = useLocation({
    select: (l) => l.pathname === grindPaths.history,
  });
  const search = useSearch({ strict: false });
  const router = useRouter();
  const ownEntry = useLocation({
    select: (l) => l.state.workPlayer === event.id,
  });
  const settling = useRef(false);
  const roster = useRef<HTMLElement>(null);
  const filter = useReservationFilter(event);
  const navigate = useNavigate();
  // A selection is explicit. Filtering or a poll must not open another person's work.
  const player = search.reservation;
  const focus = useRef<"roster" | null>(null);
  const returnTo = useRef<string | undefined>(undefined);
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
      if (settling.current || focus.current === "roster") return;
      toast("This pair is no longer on the list", "neutral");
      focus.current = "roster";
      returnTo.current = undefined;
      if (ownEntry) router.history.back();
      else
        void navigate({
          to: ".",
          search: scopedSearch(
            search,
            guild,
            history ? { event: event.id } : { range: search.range },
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
    history,
    player,
    identity,
    ownEntry,
    router,
    navigate,
    search,
    guild,
    event.id,
  ]);
  // What is set on the open pair is asked about before another takes its place.
  const leaving = useRef<Leaving>(null);
  function selectPlayer(id?: string) {
    if (id && id !== player && leaving.current)
      return leaving.current(() => takeUp(id));
    takeUp(id);
  }
  function takeUp(id?: string) {
    // Pressed again beside its own row: its title has the focus.
    if (id && id === player) {
      document.querySelector<HTMLElement>(".shell-side--task h2")?.focus();
      return;
    }
    focus.current = id ? null : "roster";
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
        ...(history ? { event: event.id } : { range: search.range }),
        reservation: id,
      }),
      state: id && (!player || ownEntry) ? { workPlayer: event.id } : {},
      replace: !!player || !id,
      resetScroll: false,
    });
  }
  useLayoutEffect(() => {
    if (focus.current !== "roster" || player) return;
    focus.current = null;
    const list = roster.current;
    const opener = list?.querySelector<HTMLElement>(
      `[data-player="${CSS.escape(returnTo.current ?? "")}"]`,
    );
    const target =
      opener ?? list?.querySelector<HTMLElement>("input[type=search]") ?? list;
    // The sheet releases its focus trap and restores the original opener
    // after unmount. Next player and a removed booking need a new target.
    queueMicrotask(() => {
      if (target?.isConnected) target.focus();
    });
  }, [player]);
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
  const close = () => selectPlayer();
  const open =
    booking ?? walkIn ?? event.walkIns.find((w) => w.user_id === player);
  return (
    <>
      {history &&
        !player &&
        (operator && !error ? (
          <RosterTours event={event} filter={filter} />
        ) : (
          <GrindPlans />
        ))}
      <page.Head
        event={event}
        now={now}
        open={
          canScan &&
          !error && (
            <Link
              className={buttonClass({ variant: "primary" })}
              to="/apps/sharpening"
              search={scopedSearch(search, guild, { event: event.id })}
            >
              {GO_TO_BENCH}
            </Link>
          )
        }
      />
      <div
        className={`session-work grind-session-page${quiet ? " grind-session-page--quiet" : ""}`}
      >
        <div className="session-work__columns">
          <section
            ref={roster}
            className="session-work__roster"
            data-tour={history ? "grind-reviewed-filter" : undefined}
            data-tour-control=".grind-session-page__bar .ui-chips__chip:last-child"
            aria-label="Skates"
            tabIndex={-1}
          >
            <h2 className="sr-only">Skates</h2>
            {error && <Failure error={error} retry={retry} action={false} />}
            <page.Roster
              event={event}
              filter={filter}
              selected={player}
              busy={!!error}
              canScan={canScan}
              onSelect={selectPlayer}
            />
          </section>
          <div className="session-work__side">
            {player &&
              !removed &&
              (open ? (
                <page.Player
                  key={player}
                  leaving={leaving}
                  event={event}
                  player={player}
                  name={open.name}
                  close={close}
                  settle={(on) => {
                    settling.current = on;
                  }}
                  error={error}
                  retry={retry}
                />
              ) : (
                <Task title="Pair" links={quiet} onClose={close}>
                  <Empty>Pair not found</Empty>
                </Task>
              ))}
            <page.Side event={event} review={review} />
          </div>
        </div>
      </div>
    </>
  );
}
