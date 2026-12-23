import { useLocation, useSearch } from "@tanstack/react-router";
import { lazy, Suspense } from "react";
import { grindPaths } from "../../routes";
import { Pending } from "../../ui";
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

function Destination() {
  const { pathname } = useLocation();
  switch (pathname) {
    case grindPaths.labels:
      return <Labels />;
  }
  return null;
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
          : pathname === grindPaths.schedule || pathname === grindPaths.import
            ? Plan
            : pathname === grindPaths.reports
              ? Reports
              : null;
  if (Own)
    return (
      <Suspense fallback={<Pending page />}>
        <Own />
      </Suspense>
    );
  if (pathname === grindPaths.history && event)
    return (
      <Suspense fallback={<Pending page />}>
        <Session eventId={event} />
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
