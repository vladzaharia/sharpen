import { type UseQueryResult, useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { type Dashboard, dashboardQuery } from "./client";
import { Failure, Pending } from "./ui";
import { useWorkspace } from "./workspace";

export function QueryContent<T>({
  query,
  children,
}: {
  query: UseQueryResult<T, Error>;
  children: (data: T) => ReactNode;
}) {
  if (query.isPending) return <Pending />;
  if (query.isError && query.data === undefined)
    return <Failure error={query.error} retry={() => void query.refetch()} />;
  return (
    <>
      {query.isError && (
        <Failure error={query.error} retry={() => void query.refetch()} />
      )}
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

export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}
