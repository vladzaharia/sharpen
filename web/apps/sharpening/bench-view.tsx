import {
  useLocation,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { CalendarClock, CheckCheck, DoorOpen } from "lucide-react";
import {
  type ReactElement,
  type ReactNode,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { Block } from "../../../packages/ui/src";
import { media } from "../../../packages/ui/src/tokens";
import { WALK_IN } from "../../../src/copy";
import { gameDay } from "../../../src/core/game-clock";
import { WORK_GRACE_SECONDS, workEndsAt } from "../../../src/session-state";
import type { Job } from "../../../src/shell/jobs";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import type { EventRoster } from "../../client";
import { grindPaths } from "../../routes";
import { useSessionClock } from "../../session-clock";
import { onNewPerson } from "../../shell/memory";
import { Next } from "../../shell/next";
import { useMedia } from "../../shell/standing";
import { useTourRest } from "../../tour/context";
import { News } from "../../tour/news";
import { scopedSearch, useWorkspace } from "../../workspace";
import { type BenchActions, BenchProvider } from "./bench/context";
import { DoneBody, EmptyBody } from "./bench/done";
import { Evening } from "./bench/evening";
import { PairBody, pairLook } from "./bench/pair";
import { SessionBody, sessionLook } from "./bench/sessions";
import { Fault, Retry } from "./bench/state";
import { WalkInBody } from "./bench/walk-in";
import {
  type Attempt,
  type BenchJob,
  benchJobs,
  DONE_JOB,
  type Draft,
  dropAttempts,
  finishedWork,
  type OtherSession,
  pairJob,
  WALK_IN_JOB,
  waitingOf,
  walkInJobs,
} from "./jobs";
import { PairOver } from "./pair-over";
import {
  benchWalkSteps,
  GrindPlans,
  receiptSteps,
  walkSteps,
  workSubject,
} from "./work-tours";

// Kept by session, so a look at the rings does not lose what was set on a pair.
const sessionsKept = new Map<string, ReturnType<typeof newKept>>();
onNewPerson(() => sessionsKept.clear());
function newKept() {
  const watchers = new Set<() => void>();
  let edition = 0;
  return {
    drafts: new Map<string, Draft>(),
    attempts: new Map<string, Attempt>(),
    /** The order last read, which says who has left it. */
    listed: undefined as string[] | undefined,
    /** The bench and the scanner's sheet draw the same drafts. */
    redraw: () => {
      edition += 1;
      for (const watcher of watchers) watcher();
    },
    edition: () => edition,
    watch: (watcher: () => void) => {
      watchers.add(watcher);
      return () => void watchers.delete(watcher);
    },
  };
}
export function keptFor(key: string) {
  const kept = sessionsKept.get(key) ?? newKept();
  sessionsKept.set(key, kept);
  return kept;
}

type LeadJob = Job & { kind: "lead" };
/** What is in hand before the pairs: the scanner, or a label opened by its address. */
export type Lead = {
  id: string;
  paint: "black" | "snow";
  sign: ReactElement;
  name: string;
  body: ReactNode;
};

/** The bench: the pair in hand, who waits behind it, and what is finished. */
export function BenchView({
  event,
  walkIn,
  sessions,
  zone = DEFAULT_TIMEZONE,
  now: readAt,
  error,
  retry,
  actions,
  resting,
  lead,
  onChoose,
}: {
  event?: EventRoster;
  /** Opened to add somebody. */
  walkIn: boolean;
  sessions: OtherSession[];
  zone?: string;
  now: number;
  error: Error | null;
  retry: () => void;
  actions: BenchActions;
  /** The camera or a player lies over it. */
  resting: boolean;
  lead?: Lead;
  onChoose: (session: string) => void;
}) {
  const { guild, serverClock } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const { history } = useRouter();
  const [adding, setAdding] = useState(walkIn);
  const kept = keptFor(`${guild}:${event?.id ?? ""}`);
  const { drafts, attempts, redraw } = kept;
  const edition = useSyncExternalStore(kept.watch, kept.edition);
  const [late, setLate] = useState<string>();
  // A pair just added is not listed until the roster is read again.
  const [wanted, setWanted] = useState<string>();
  const [told, tell] = useState<string>();
  const phone = !useMedia(media.side);
  // A save that was not answered and shows as recorded is over: nothing is left to try again.
  // Nor is one kept for a pair that left the bench, to come back with the player added again.
  useEffect(() => {
    if (event) dropAttempts(kept, event);
  });
  const ends = event && workEndsAt(event);
  const now = useSessionClock(
    event && ends
      ? [
          { startsAt: event.startsAt, endsAt: ends - WORK_GRACE_SECONDS },
          { startsAt: ends },
        ]
      : [],
    event?.timeZone ?? zone,
    serverClock,
  );
  const canWork =
    !event ||
    (event.workOpen &&
      event.status !== "cancelled" &&
      (!event.capacity || !ends || now < ends));
  const open = (job: string) => {
    const { pathname, search: asked, hash, state } = history.location;
    const query = new URLSearchParams(asked);
    query.set("open", job);
    history.replace(`${pathname}?${query}${hash}`, state);
  };
  const details = (player: string) => {
    setLate(undefined);
    void navigate({
      to: ".",
      search: scopedSearch(search, guild, {
        event: event?.id,
        reservation: player,
        // The pair stays open behind its page.
        open: event?.order.includes(player)
          ? pairJob(player)
          : (search.open as string | undefined),
      }),
      state: { workPlayer: event?.id },
      resetScroll: false,
    });
  };
  const listed = !!wanted && !!event?.order.includes(wanted);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the asked pair is listed
  useEffect(() => {
    if (!wanted || !listed) return;
    setWanted(undefined);
    setAdding(false);
    open(pairJob(wanted));
  }, [wanted, listed]);
  const zoneHere = event?.timeZone ?? zone;
  const jobs: (BenchJob | LeadJob)[] = event
    ? benchJobs(event, sessions, adding)
    : walkInJobs(sessions);
  if (lead)
    jobs.unshift({ id: lead.id, kind: "lead", place: "bench", rank: -1 });
  const [first] = event?.order ?? [];
  // The pair that stands after the one in hand.
  const pairs = jobs.filter(({ kind }) => kind === "pair");
  const inHand = pairs.find(({ id }) => id === search.open) ?? pairs[0];
  const upNext = pairs.find((job) => job !== inHand)?.id;

  // The open pair leaves the page while the scanner lies over it, unless the scanner shows a
  // player of its own. Its tour waits for it.
  const under = !!event && !!search.reservation && !walkIn;
  useTourRest(under && resting && !actions.reviewing);
  return (
    <BenchProvider
      value={{
        ...actions,
        zone: zoneHere,
        now: readAt,
        canWork,
        fault: error ? (
          <Fault
            said="Couldn’t load the bench"
            fix={<Retry onClick={retry} />}
          />
        ) : !canWork ? (
          <Fault said="This session is closed" />
        ) : undefined,
        add: () => {
          setWanted(undefined);
          setAdding(true);
          open(WALK_IN_JOB);
        },
        cancelAdd: () => setAdding(false),
        show: setWanted,
        details,
        correct: (player) => {
          details(player);
          setLate(player);
        },
        tell,
        choose: onChoose,
        sessions,
        drafts,
        attempts,
        redraw,
        edition,
      }}
    >
      <div className={lead ? "grind-bench grind-scan__bench" : "grind-bench"}>
        <Next
          jobs={jobs}
          beside={(job) => (
            <BenchTours
              event={event}
              adding={adding || !event}
              first={first}
              reviewing={job?.id === DONE_JOB}
              quiet={resting || !!error || !canWork}
            />
          )}
          under={(job) =>
            phone &&
            event &&
            job?.kind === "pair" && (
              <div className="grind-bench__told" data-receipts="">
                <Evening event={event} told={told} />
              </div>
            )
          }
          render={{
            lead: (job) => (
              <Block
                id={job.id}
                paint={lead?.paint ?? "black"}
                heading="h2"
                shut={{ sign: lead?.sign ?? <></>, name: lead?.name ?? "" }}
              >
                {lead?.body}
              </Block>
            ),
            pair: (job) => {
              const pair = event && waitingOf(event, job.player);
              return event && pair ? (
                <Block
                  id={job.id}
                  paint="accent"
                  heading="h2"
                  tour={job.id === upNext ? "grind-up-next" : undefined}
                  openMark={{
                    tour: "grind-skater",
                    frame: ".ui-strip__sign, .ui-strip__name",
                  }}
                  {...pairLook(event, pair)}
                >
                  <PairBody key={pair.hollow_id} event={event} pair={pair} />
                </Block>
              ) : (
                <Block
                  id={job.id}
                  paint="accent"
                  heading="h2"
                  shut={{ name: "Pair" }}
                >
                  {null}
                </Block>
              );
            },
            walkin: (job) => (
              <Block
                id={job.id}
                paint="snow"
                heading="h2"
                shut={{ sign: <DoorOpen aria-hidden />, name: WALK_IN }}
              >
                <WalkInBody
                  event={event}
                  leave={event ? () => setAdding(false) : undefined}
                />
              </Block>
            ),
            done: (job) => (
              <Block
                id={job.id}
                paint={event?.order.length ? "steel" : "snow"}
                heading="h2"
                tour="grind-done"
                shut={{
                  sign: <CheckCheck aria-hidden />,
                  name: `${event ? finishedWork(event).length : 0} done`,
                  fact: event && <Sharpened event={event} />,
                }}
                opened={
                  event && {
                    sign: <CheckCheck aria-hidden />,
                    name: gameDay(event.startsAt, now, event.timeZone),
                  }
                }
              >
                {event && <DoneBody event={event} />}
              </Block>
            ),
            empty: (job) => (
              <Block
                id={job.id}
                paint="snow"
                heading="h2"
                shut={{
                  sign: <CalendarClock aria-hidden />,
                  name: event?.description ?? "Session",
                }}
              >
                <EmptyBody />
              </Block>
            ),
            session: (job) => (
              <Block
                id={job.id}
                paint="steel"
                heading="h2"
                tour="grind-upcoming"
                {...sessionLook(job.session, zone)}
              >
                <SessionBody
                  session={job.session}
                  zone={zone}
                  onChoose={onChoose}
                />
              </Block>
            ),
          }}
        />
      </div>
      {!error && !walkIn && <News app="grind" guild={guild} />}
      {event && search.reservation && !walkIn && !resting && (
        <PairOver
          key={`${event.id}:${search.reservation}`}
          event={event}
          player={search.reservation}
          late={late === search.reservation}
          behind={
            (search.open ?? pairJob(first ?? "")) ===
              pairJob(search.reservation) && !adding
          }
          stop={
            error
              ? {
                  said: "Couldn’t load this pair",
                  fix: { label: "Try again", run: retry },
                }
              : canWork
                ? undefined
                : { said: "This session is closed" }
          }
        />
      )}
    </BenchProvider>
  );
}

function Sharpened({ event }: { event: EventRoster }) {
  const count = finishedWork(event).filter((item) => item.sharpened).length;
  return <>{count} sharpened</>;
}

/** The first pair in the server's order is the example; a filter or a draft cannot change it. */
function BenchTours({
  event,
  adding,
  first,
  reviewing,
  quiet,
}: {
  event?: EventRoster;
  adding: boolean;
  first?: string;
  /** What is done stands open, so its tour begins inside. */
  reviewing: boolean;
  quiet: boolean;
}) {
  const onBench = useLocation({
    select: (l) => l.pathname !== grindPaths.walkIn,
  });
  const addSteps = onBench ? benchWalkSteps : walkSteps;
  const short = useMedia("(max-height: 30em)");
  const beside = useMedia(media.side);
  const low = short && beside;
  if (quiet) return <GrindPlans />;
  if (adding || !event)
    return (
      <GrindPlans
        pair={{ subject: event?.id ?? "unattached", steps: addSteps }}
      />
    );
  const subject = `${event.id}:${first ?? ""}`;
  const [latest] = finishedWork(event);
  const receiptFrom = (list: string) =>
    latest && {
      subject: workSubject(event.id, latest.player, latest.at, latest.slot),
      steps: [
        list,
        "grind-open-receipt",
        ...receiptSteps(
          latest.booked ? "booking" : latest.sharpened ? "walk" : "cancelled",
        ),
      ],
      offer: false,
    };
  const pair = first && waitingOf(event, first);
  if (!pair)
    return (
      <GrindPlans
        pair={{
          subject: event.id,
          steps: ["grind-scan", "grind-empty-walk", ...benchWalkSteps],
        }}
        receipt={receiptFrom("grind-reviewed-filter")}
      />
    );
  return (
    <GrindPlans
      pair={{
        subject,
        steps: [
          "grind-menu-scan",
          ...(event.order.length > 1 ? ["grind-up-next"] : []),
          "grind-more",
        ],
      }}
      hollow={{
        subject,
        steps: [
          "grind-requested",
          "grind-actual",
          "grind-passes",
          ...(pair.hollow_change ? ["grind-change"] : []),
        ],
        offer: false,
      }}
      receipt={receiptFrom(reviewing ? "grind-reviewed-filter" : "grind-done")}
      finish={{
        subject,
        steps: [
          "grind-skater",
          // On a short desktop it stands under More, with nothing to point at.
          ...(!low &&
          event.reservations.some(({ user_id }) => user_id === first)
            ? ["grind-not-sharpened"]
            : []),
          "grind-complete",
        ],
        offer: false,
      }}
    />
  );
}
