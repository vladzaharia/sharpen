import { type UseQueryResult, useQuery } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import {
  ApiError,
  type Dashboard,
  dashboardQuery,
  type SettingsData,
  settingsQuery,
} from "./client";
import { accessRefused } from "./query-client";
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

export function QueryContent<T>({
  query,
  children,
  accessAction,
  headed,
}: {
  query: UseQueryResult<T, Error>;
  accessAction?: ReactNode;
  /** Whether its heading stands already, so that only the rows are waited for. */
  headed?: boolean;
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
  if (query.isError && (query.data === undefined || accessRefused(query.error)))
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
