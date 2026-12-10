import { type UseQueryResult, useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import {
  ApiError,
  type Dashboard,
  dashboardQuery,
  type SettingsData,
  settingsQuery,
} from "./client";
import { Failure, Pending } from "./ui";
import { SignIn, useWorkspace } from "./workspace";

export function QueryContent<T>({
  query,
  children,
}: {
  query: UseQueryResult<T, Error>;
  children: (data: T) => ReactNode;
}) {
  const failure = query.isError && (
    <Failure
      error={query.error}
      retry={() => void query.refetch()}
      action={
        query.error instanceof ApiError && query.error.status === 401 ? (
          <SignIn />
        ) : undefined
      }
    />
  );
  if (query.isPending) return <Pending page />;
  if (query.isError && query.data === undefined) return failure;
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
