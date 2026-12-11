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
import { MODULE_NAMES, TOUR_COPY } from "../../src/copy";
import { moduleOn } from "../../src/core/module-registry";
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
  type TourStatus,
} from "../../src/core/tours";
import { dashboardQuery, get, post, workspaceKey } from "../client";
import { Button } from "../ui";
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
 * demo tour still starts by itself, behind its test-only flag, for the browser check.
 */
export function TourProvider({
  guild,
  reach,
  open,
  children,
}: {
  guild: string;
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
  const modules = useQuery({ ...dashboardQuery(guild), enabled: !!running });
  const progress = tours.data?.progress;
  const mine = useMemo(
    () =>
      demo
        ? [DEMO_TOUR]
        : TOURS.filter((tour) => tours.data?.available.includes(tour.id)),
    [demo, tours.data?.available],
  );
  const here = running
    ? undefined
    : mine.find((t) => onPage(t.where, pathname));
  // What to start on this page: the tour's top, or the step a reload left a started one on.
  const due = (() => {
    if (running || !progress) return null;
    for (const tour of mine) {
      if (handled.has(tour.id) || !shouldOffer(tour, progress[tour.id]))
        continue;
      const at = resumeStep(tour, progress[tour.id]);
      if (at > 0 && onPage(tour.steps[at]?.route ?? tour.where, pathname))
        return { tour, at };
      if (onPage(tour.where, pathname)) return { tour, at: 0 };
    }
    return null;
  })();

  function begin(tour: TourDescriptor, at: number) {
    setHandled((was) => new Set(was).add(tour.id));
    // A page this person cannot open drops out of the tour.
    const steps = tour.steps.filter((step) => reach(step.route));
    if (steps.length) setRunning({ tour: { ...tour, steps }, at });
  }
  useEffect(() => {
    if (due && (demo || due.at > 0)) begin(due.tour, due.at);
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
  function later(tour: TourDescriptor) {
    setHandled((was) => new Set(was).add(tour.id));
    remember(tour, "dismissed", 0);
    void get<Tours>("/api/tours", { guild })
      .then((fresh) =>
        post("/api/tours", guild, fresh.csrf, {
          requestId: crypto.randomUUID(),
          tour: tour.id,
          status: "dismissed",
          step: 0,
          version: tour.version,
        }),
      )
      .catch(() => undefined);
  }

  const offer = !demo && due?.at === 0 ? due.tour : null;
  const start = here ? { tour: here, start: () => begin(here, 0) } : null;
  const ending =
    !!running && !!modules.data && !moduleOn(modules.data, running.tour.module);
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
                if (outcome && outcome !== "quiet")
                  remember(running.tour, outcome, 0);
                setRunning(null);
              }}
            />
          </Suspense>
        </Contained>
      )}
    </TourContext.Provider>
  );
}

/** The card that asks once whether to take a tour, on the page the tour starts on. */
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
      if (event.key === "Escape" && !event.defaultPrevented) onLater();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onLater]);
  return (
    <div className="tour-layer">
      <section
        className="coach coach--offer"
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
      >
        <header className="coach-heading">
          <h2 id={titleId}>{TOUR_COPY.offer(MODULE_NAMES[tour.module])}</h2>
        </header>
        <footer className="coach-footer">
          <Button variant="quiet" onClick={onLater}>
            {TOUR_COPY.later}
          </Button>
          <Button variant="primary" onClick={onStart}>
            {TOUR_COPY.start}
          </Button>
        </footer>
      </section>
    </div>
  );
}
