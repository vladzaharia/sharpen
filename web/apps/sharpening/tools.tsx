import { Link, useLocation, useSearch } from "@tanstack/react-router";
import { lazy, Suspense } from "react";
import { grindPaths } from "../../routes";
import { Empty, Pending } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { GrindPage } from "./frame";

const Rings = lazy(async () => ({
  default: (await import("./rings-page")).Rings,
}));
const Requests = lazy(async () => ({
  default: (await import("./requests-page")).Requests,
}));
const Labels = lazy(async () => ({
  default: (await import("../../labels")).Labels,
}));
const Sessions = lazy(async () => ({
  default: (await import("../../operations")).Sessions,
}));
const Directory = lazy(async () => ({
  default: (await import("./sessions")).Sessions,
}));
const Reports = lazy(async () => ({
  default: (await import("../../operations")).Reports,
}));
const Session = lazy(async () => ({
  default: (await import("../../event-view")).Session,
}));

function Destination() {
  const { pathname } = useLocation();
  const { guild, scheduler } = useWorkspace();
  const search = useSearch({ strict: false });
  switch (pathname) {
    case grindPaths.labels:
      return <Labels />;
    case grindPaths.reports:
      return <Reports />;
    case grindPaths.history:
      return search.event ? <Session eventId={search.event} /> : <Sessions />;
    case grindPaths.schedule:
    case grindPaths.import:
      if (!scheduler)
        return (
          <Empty
            action={
              <Link
                className="button"
                to={grindPaths.sessions}
                search={scopedSearch(search, guild)}
              >
                Sessions
              </Link>
            }
          >
            Scheduling access required.
          </Empty>
        );
  }
  return <Sessions />;
}

/** Each destination loads only its own data, after workspace and module checks. */
export function GrindTools() {
  const { pathname } = useLocation();
  const { event } = useSearch({ strict: false });
  // These stand in the frame by themselves.
  const Own =
    pathname === grindPaths.hollows
      ? Rings
      : pathname === grindPaths.requests
        ? Requests
        : pathname === grindPaths.sessions ||
            (pathname === grindPaths.history && !event)
          ? Directory
          : null;
  if (Own)
    return (
      <Suspense fallback={<Pending page />}>
        <Own />
      </Suspense>
    );
  return (
    <GrindPage wide>
      <Suspense fallback={<Pending page />}>
        <Destination />
      </Suspense>
    </GrindPage>
  );
}
