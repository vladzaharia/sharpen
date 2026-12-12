import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import {
  Component,
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useId,
  useMemo,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { MODULE_NAMES, TOUR_COPY } from "../../src/copy";
import { MODULE_IDS, moduleOn } from "../../src/core/module-registry";
import {
  DEMO_TOUR,
  mergeProgress,
  onPage,
  resumeStep,
  shouldOffer,
  TOUR_DEMO_FLAG,
  TOURS,
  type TourDescriptor,
  type TourProgress,
  type TourRank,
  type TourStatus,
  toursFor,
} from "../../src/core/tours";
import {
  dashboardQuery,
  get,
  post,
  settingsQuery,
  workspaceKey,
} from "../client";
import { Button, toast } from "../ui";
import { TourContext } from "./context";

type Tours = {
  progress: Record<string, TourProgress>;
  available: string[];
  csrf: string;
};

/** The engine loads only when a tour runs. */
const TourEngine = lazy(() => import("./engine"));

/** A tour that fails to load or run leaves the page as it was. */
class Contained extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

const demoOn = () => {
  try {
    return localStorage.getItem(TOUR_DEMO_FLAG) === "1";
  } catch {
    return false;
  }
};

/**
 * Offers each tour once on the page it starts on, resumes a started one on its step's page after
 * a reload, and keeps a running tour going across the pages it visits. Ends it quietly when its
 * module goes off. The header Tour button on that page starts it again at any time. The internal
 * demo tour still starts by itself, behind its test-only flag, for the browser check. In Game Day
 * (`surface`) the same provider runs that app's own tour: the server already says who may take it,
 * and it opens by itself at step 1, once, when that step's anchor is on screen.
 */
export function TourProvider({
  guild,
  reach,
  open,
  administrator = false,
  operator,
  manager,
  scheduler = false,
  surface,
  children,
}: {
  guild: string;
  /** The app the tours belong to; the dashboard's when absent. */
  surface?: "gameday";
  administrator?: boolean;
  scheduler?: boolean;
  /** Whether this person works the Sharpening pages. */
  operator: boolean;
  /** Whether this person is a manager or administrator. */
  manager: boolean;
  /** Whether this person can see that page. */
  reach: (pathname: string) => boolean;
  /** Goes to that page, keeping the server. */
  open: (pathname: string) => Promise<unknown>;
  children: ReactNode;
}) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const client = useQueryClient();
  const [handled, setHandled] = useState<ReadonlySet<string>>(new Set());
  const [running, setRunning] = useState<{
    tour: TourDescriptor;
    at: number;
  } | null>(null);
  const demo = demoOn();
  const key = [...workspaceKey(guild), "tours"];
  const tours = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => get<Tours>("/api/tours", { guild, signal }),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  const modules = useQuery({
    ...dashboardQuery(guild),
    enabled: !!running && !surface && operator,
  });
  const progress = tours.data?.progress;
  const mine = useMemo(
    () =>
      demo && !surface
        ? [DEMO_TOUR]
        : TOURS.filter(
            (tour) =>
              tour.surface === surface &&
              tours.data?.available.includes(tour.id),
          ),
    [demo, surface, tours.data?.available],
  );
  // Game Day offers its tour only where the first step's anchor is on screen: a day with no game
  // has nothing to point at, and the tour waits for one.
  const first = surface ? mine[0]?.steps[0] : undefined;
  const ready = useAnchorShown(first?.anchor);
  // The page's Tour button comes from what the workspace already read, so it is there at first
  // paint and does not wait for the tours read.
  const settings = useQuery({
    ...settingsQuery(guild),
    retry: false,
    enabled: !surface,
  });
  const ranks = new Set<TourRank>();
  if (administrator) ranks.add("administrator");
  if (manager) ranks.add("manager");
  if (operator) ranks.add("sharpener");
  const eligible = surface
    ? ready
      ? mine
      : []
    : demo
      ? [DEMO_TOUR]
      : toursFor(
          TOURS.filter((tour) => !tour.surface),
          {
            modules: new Set(
              MODULE_IDS.filter(
                (id) => settings.data && moduleOn(settings.data, id),
              ),
            ),
            ranks,
          },
        );
  const here = eligible.find((t) => onPage(t.where, pathname));
  // What to start on this page: a started tour resumes on its step's page; otherwise the first
  // tour not yet seen is offered, Teams before Sharpening, on any page one of them starts on.
  const due = (() => {
    if (running || !progress) return null;
    const pending = mine.filter(
      (tour) => !handled.has(tour.id) && shouldOffer(tour, progress[tour.id]),
    );
    for (const tour of pending) {
      const at = resumeStep(tour, progress[tour.id]);
      if (at > 0 && onPage(tour.steps[at]?.route ?? tour.where, pathname))
        return { tour, at };
    }
    // Only a first offer waits for its first anchor; a started tour resumes on its own page.
    // Game Day opens its tour by itself, once: never for a person with any progress on it.
    const fresh = surface
      ? pending.filter((tour) => {
          const stored = progress[tour.id];
          return !stored || stored.version < tour.version;
        })
      : pending;
    return ready || !surface
      ? fresh.some((tour) => onPage(tour.where, pathname))
        ? { tour: fresh[0] as TourDescriptor, at: 0 }
        : null
      : null;
  })();

  function begin(tour: TourDescriptor, at: number) {
    setHandled((was) => new Set(was).add(tour.id));
    // A page this person cannot open drops out of the tour.
    const steps = tour.steps.filter(
      (step) =>
        reach(step.route) && (step.anchor !== "sessions-schedule" || scheduler),
    );
    if (steps.length) setRunning({ tour: { ...tour, steps }, at });
  }
  useEffect(() => {
    if (due && (demo || surface || due.at > 0)) begin(due.tour, due.at);
  });

  function remember(tour: TourDescriptor, status: TourStatus, step: number) {
    client.setQueryData<Tours>(key, (data) =>
      data
        ? {
            ...data,
            progress: {
              ...data.progress,
              [tour.id]: mergeProgress(data.progress[tour.id], {
                status,
                step,
                version: tour.version,
                updatedAt: Date.now(),
              }),
            },
          }
        : data,
    );
  }
  function save(tour: TourDescriptor, status: TourStatus, step: number) {
    return get<Tours>("/api/tours", { guild }).then((fresh) =>
      post("/api/tours", guild, fresh.csrf, {
        requestId: crypto.randomUUID(),
        tour: tour.id,
        status,
        step,
        version: tour.version,
      }),
    );
  }
  function later(tour: TourDescriptor) {
    setHandled((was) => new Set(was).add(tour.id));
    save(tour, "dismissed", 0).then(
      () => remember(tour, "dismissed", 0),
      (error: unknown) =>
        toast(
          error instanceof Error ? error.message : "Unable to save.",
          "error",
        ),
    );
  }

  const offer = !demo && !surface && due?.at === 0 ? due.tour : null;
  const start = here
    ? { tour: here, running: !!running, start: () => begin(here, 0) }
    : null;
  const activeModules = operator ? modules.data : settings.data;
  const ending =
    !!running &&
    !!activeModules &&
    !moduleOn(activeModules, running.tour.module);
  useEffect(() => {
    // Unmounting the engine ends the tour quietly.
    if (ending) setRunning(null);
  }, [ending]);
  return (
    <TourContext.Provider value={start}>
      {children}
      {offer && (
        <Offer
          key={offer.id}
          tour={offer}
          onStart={() => begin(offer, 0)}
          onLater={() => later(offer)}
        />
      )}
      {running && !ending && (
        <Contained>
          <Suspense fallback={null}>
            <TourEngine
              tour={running.tour}
              at={running.at}
              guild={guild}
              reach={reach}
              open={open}
              onEnd={(outcome) => {
                const { tour } = running;
                if (outcome && outcome !== "quiet") remember(tour, outcome, 0);
                // Ending quietly while still on the tour's own pages means no step could be
                // shown: that counts as taken, or it would be offered on every load.
                else if (
                  outcome === "quiet" &&
                  !ending &&
                  tour.steps.some((step) =>
                    onPage(step.route, location.pathname),
                  )
                ) {
                  remember(tour, "done", 0);
                  void save(tour, "done", 0).catch(() => undefined);
                }
                setRunning(null);
              }}
            />
          </Suspense>
        </Contained>
      )}
    </TourContext.Provider>
  );
}

/** The card that asks once whether to take a tour: the last thing on the page, in the flow. */
function Offer({
  tour,
  onStart,
  onLater,
}: {
  tour: TourDescriptor;
  onStart: () => void;
  onLater: () => void;
}) {
  const titleId = useId();
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // A dialog, sheet or open list takes its own Escape first.
      if (
        document.querySelector(
          '[role="dialog"]:not(.coach), [role="alertdialog"], [role="listbox"], [role="menu"]',
        )
      )
        return;
      onLater();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onLater]);
  const slot = useLastIn("#main");
  if (!slot) return null;
  return createPortal(
    <section
      className="coach coach--offer"
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
    >
      <header className="coach-heading">
        <h2 id={titleId}>
          {TOUR_COPY.offer(tour.label ?? MODULE_NAMES[tour.module])}
        </h2>
      </header>
      <footer className="coach-footer">
        <Button variant="quiet" onClick={onLater}>
          {TOUR_COPY.later}
        </Button>
        <Button variant="primary" onClick={onStart}>
          {TOUR_COPY.start}
        </Button>
      </footer>
    </section>,
    slot,
  );
}

/** Whether an element with this `data-tour` value is on screen, watched as the page changes. */
function useAnchorShown(anchor: string | undefined) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!anchor) return setShown(false);
    const look = () =>
      setShown(
        [
          ...document.querySelectorAll(`[data-tour="${CSS.escape(anchor)}"]`),
        ].some((node) => node.getBoundingClientRect().width > 0),
      );
    look();
    const watch = new MutationObserver(look);
    watch.observe(document.body, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [anchor]);
  return shown;
}

/** A node that stays the last child of the page, however its content loads in after it. */
function useLastIn(selector: string) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const main = document.querySelector<HTMLElement>(selector);
    if (!main) return;
    const node = document.createElement("div");
    node.className = "coach-slot";
    const last = () => {
      if (main.lastElementChild !== node) main.appendChild(node);
    };
    last();
    const watch = new MutationObserver(last);
    watch.observe(main, { childList: true });
    setSlot(node);
    return () => {
      watch.disconnect();
      node.remove();
    };
  }, [selector]);
  return slot;
}
