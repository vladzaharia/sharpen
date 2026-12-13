import { type UseQueryResult, useQuery } from "@tanstack/react-query";
import { type ComponentProps, type ReactNode, useEffect, useRef } from "react";
import {
  ApiError,
  type Dashboard,
  dashboardQuery,
  type SettingsData,
  settingsQuery,
} from "./client";
import { accessLost } from "./query-client";
import { Failure, Pending } from "./ui";
import { SignIn, useWorkspace } from "./workspace";

/** Focus recovery only when the page lost the previous focus target. */
export function QueryFailure({
  error,
  action,
  accessAction,
  ...props
}: ComponentProps<typeof Failure> & { accessAction?: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const blocked = accessLost(error);
  useEffect(() => {
    if (!blocked || document.activeElement !== document.body) return;
    const target =
      root.current?.querySelector<HTMLElement>("a[href], button:enabled") ??
      root.current;
    target?.focus();
  }, [blocked]);
  if (!blocked) return <Failure error={error} action={action} {...props} />;
  return (
    <div ref={root} tabIndex={-1}>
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

export function QueryContent<T>({
  query,
  children,
  accessAction,
}: {
  query: UseQueryResult<T, Error>;
  accessAction?: ReactNode;
  children: (data: T) => ReactNode;
}) {
  const failure = query.isError && (
    <QueryFailure
      error={query.error}
      retry={() => void query.refetch()}
      accessAction={accessAction}
    />
  );
  if (query.isPending) return <Pending page />;
  if (query.isError && (query.data === undefined || accessLost(query.error)))
    return failure;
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
