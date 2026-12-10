import { useQuery } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { Component, lazy, type ReactNode, Suspense, useState } from "react";
import { moduleOn } from "../../src/core/module-registry";
import {
  DEMO_TOUR,
  onPage,
  resumeStep,
  TOUR_DEMO_FLAG,
  type TourDescriptor,
  type TourProgress,
} from "../../src/core/tours";
import { dashboardQuery, get, workspaceKey } from "../client";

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
 * Starts a tour on the page it is offered on, or resumes a started one on its step's page after
 * a reload, and keeps it running across the pages it visits. Ends it quietly when its module goes
 * off. Only the internal demo tour runs for now, behind a test-only flag; S10 offers the real
 * tours from `/api/tours`.
 */
export function TourLauncher({
  guild,
  reach,
  open,
}: {
  guild: string;
  /** Whether this person can see that page. */
  reach: (pathname: string) => boolean;
  /** Goes to that page, keeping the server. */
  open: (pathname: string) => Promise<unknown>;
}) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [ended, setEnded] = useState(false);
  const [running, setRunning] = useState<{
    tour: TourDescriptor;
    at: number;
  } | null>(null);
  const wanted = !ended && demoOn();
  const progress = useQuery({
    queryKey: [...workspaceKey(guild), "tours"],
    queryFn: ({ signal }) =>
      get<{ progress: Record<string, TourProgress> }>("/api/tours", {
        guild,
        signal,
      }),
    enabled: wanted && !running,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  const modules = useQuery({ ...dashboardQuery(guild), enabled: !!running });
  if (!wanted) return null;
  if (!running) {
    if (progress.isPending) return null;
    const tour = DEMO_TOUR;
    const at = resumeStep(tour, progress.data?.progress[tour.id]);
    // Resume on the stored step's page; on the tour's own page, start from the top.
    if (onPage(tour.steps[at]?.route ?? tour.where, pathname))
      setRunning({ tour, at });
    else if (onPage(tour.where, pathname)) setRunning({ tour, at: 0 });
    return null;
  }
  if (modules.data && !moduleOn(modules.data, running.tour.module)) {
    // Unmounting the engine ends the tour quietly.
    setEnded(true);
    return null;
  }
  return (
    <Contained>
      <Suspense fallback={null}>
        <TourEngine
          tour={running.tour}
          at={running.at}
          guild={guild}
          reach={reach}
          open={open}
          onEnd={() => setEnded(true)}
        />
      </Suspense>
    </Contained>
  );
}
