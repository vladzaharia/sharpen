import { useRouterState } from "@tanstack/react-router";
import { Component, lazy, type ReactNode, Suspense, useState } from "react";
import { DEMO_TOUR, TOUR_DEMO_FLAG } from "../../src/core/tours";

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
 * Starts a tour on the page it belongs to. Only the internal demo tour runs for now, behind a
 * test-only flag; S10 offers the real tours from `/api/tours`.
 */
export function TourLauncher({ guild }: { guild: string }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [ended, setEnded] = useState(false);
  if (ended || pathname !== DEMO_TOUR.where || !demoOn()) return null;
  return (
    <Contained>
      <Suspense fallback={null}>
        <TourEngine
          tour={DEMO_TOUR}
          guild={guild}
          onEnd={() => setEnded(true)}
        />
      </Suspense>
    </Contained>
  );
}
