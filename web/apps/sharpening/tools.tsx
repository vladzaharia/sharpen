import { Link, useLocation, useSearch } from "@tanstack/react-router";
import { lazy, Suspense } from "react";
import { grindPaths } from "../../routes";
import { Empty, Pending } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { GrindPage } from "./frame";

const Hollows = lazy(async () => ({
  default: (await import("../../equipment")).Hollows,
}));
const Requests = lazy(async () => ({
  default: (await import("../../equipment")).Requests,
}));
const Labels = lazy(async () => ({
  default: (await import("../../labels")).Labels,
}));
const Sessions = lazy(async () => ({
  default: (await import("../../operations")).Sessions,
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
    case grindPaths.hollows:
      return <Hollows />;
    case grindPaths.requests:
      return <Requests />;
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
  return (
    <GrindPage wide>
      <Suspense fallback={<Pending page />}>
        <Destination />
      </Suspense>
    </GrindPage>
  );
}
