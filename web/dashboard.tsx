import { type UseQueryResult, useQuery } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { PART_DOWN, SCENES } from "../src/copy";
import {
  ApiError,
  type Dashboard,
  dashboardQuery,
  type SettingsData,
  settingsQuery,
} from "./client";
import { Onward } from "./onward";
import { accessRefused } from "./query-client";
import { Scene } from "./shell/scene";
import { Failure, Pending, useRecoveryFocus } from "./ui";
import { SignIn, useWorkspace } from "./workspace";

export function QueryFailure({
  error,
  action,
  accessAction,
  ...props
}: ComponentProps<typeof Failure> & { accessAction?: ReactNode }) {
  const blocked = accessRefused(error);
  const root = useRecoveryFocus(blocked);
  if (!blocked) return <Failure error={error} action={action} {...props} />;
  return (
    <div ref={root} tabIndex={-1} data-recovery="">
      <Failure
        error={error}
        action={
          accessAction ??
          (error instanceof ApiError && error.status === 401 ? (
            <SignIn />
          ) : (
            action
          ))
        }
        {...props}
      />
    </div>
  );
}

/** A page read that brought nothing: nowhere, no signal or no answer gets its
 * scene. Any other refusal has something of its own to say and keeps its line. */
function ReadFailure({
  error,
  retry,
  card,
  children,
}: {
  error: Error;
  retry: () => void;
  card?: boolean;
  children: ReactNode;
}) {
  const status = error instanceof ApiError ? error.status : 0;
  if (status === 404)
    return (
      <Scene scene="missing" words={SCENES.missing} card={card}>
        <Onward className="er__btn" />
      </Scene>
    );
  if (status !== 408 && status < 500) return children;
  const offline = status === 408 && !navigator.onLine;
  const words = offline ? SCENES.offline : card ? PART_DOWN : SCENES.down;
  return (
    <Scene
      scene={offline ? "offline" : card ? "broke" : "down"}
      words={words}
      card={card}
    >
      <button type="button" className="er__btn" onClick={retry}>
        {words.action}
      </button>
    </Scene>
  );
}

export function QueryContent<T>({
  query,
  children,
  accessAction,
  headed,
  part = headed,
}: {
  query: UseQueryResult<T, Error>;
  accessAction?: ReactNode;
  /** Whether its heading stands already, so that only the rows are waited for. */
  headed?: boolean;
  /** Whether it fills a part of a page, so that a failure is a card there. */
  part?: boolean;
  children: (data: T) => ReactNode;
}) {
  const failure = query.isError && (
    <QueryFailure
      error={query.error}
      retry={() => void query.refetch()}
      accessAction={accessAction}
    />
  );
  if (query.isPending) return headed ? <Pending /> : <Pending page />;
  if (query.isError && accessRefused(query.error)) return failure;
  if (query.isError && query.data === undefined)
    return (
      <ReadFailure
        error={query.error}
        retry={() => void query.refetch()}
        card={part}
      >
        {failure}
      </ReadFailure>
    );
  return (
    <>
      {failure}
      {children(query.data as T)}
    </>
  );
}

export function DashboardContent({
  children,
}: {
  children: (data: Dashboard) => ReactNode;
}) {
  const { guild } = useWorkspace();
  return (
    <QueryContent query={useQuery(dashboardQuery(guild))}>
      {children}
    </QueryContent>
  );
}

export function SettingsReadContent({
  children,
}: {
  children: (data: SettingsData) => ReactNode;
}) {
  const { guild } = useWorkspace();
  return (
    <QueryContent query={useQuery(settingsQuery(guild))}>
      {children}
    </QueryContent>
  );
}

export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}
