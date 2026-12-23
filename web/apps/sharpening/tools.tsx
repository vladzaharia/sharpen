import { useLocation, useSearch } from "@tanstack/react-router";
import { type ComponentType, lazy, Suspense } from "react";
import { grindPaths } from "../../routes";
import { Pending } from "../../ui";

const Rings = lazy(async () => ({
  default: (await import("./rings-page")).Rings,
}));
const Requests = lazy(async () => ({
  default: (await import("./requests-page")).Requests,
}));
const Labels = lazy(async () => ({
  default: (await import("./labels-page")).Labels,
}));
const Plan = lazy(async () => ({
  default: (await import("./plan")).Plan,
}));
const Directory = lazy(async () => ({
  default: (await import("./sessions")).Sessions,
}));
const Reports = lazy(async () => ({
  default: (await import("./reports")).Reports,
}));
const Session = lazy(async () => ({
  default: (await import("./session-page")).SessionPage,
}));

const PAGES: Record<string, ComponentType> = {
  [grindPaths.hollows]: Rings,
  [grindPaths.requests]: Requests,
  [grindPaths.labels]: Labels,
  [grindPaths.sessions]: Directory,
  [grindPaths.history]: Directory,
  [grindPaths.schedule]: Plan,
  [grindPaths.import]: Plan,
  [grindPaths.reports]: Reports,
};

/** Each destination loads only its own data, after workspace and module checks. */
export function GrindTools() {
  const { pathname } = useLocation();
  const { event } = useSearch({ strict: false });
  const Page = PAGES[pathname];
  return (
    <Suspense fallback={<Pending page />}>
      {pathname === grindPaths.history && event ? (
        <Session eventId={event} />
      ) : (
        Page && <Page />
      )}
    </Suspense>
  );
}
