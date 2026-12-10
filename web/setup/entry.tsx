import { useQuery } from "@tanstack/react-query";
import { Navigate, useSearch } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { get, profileQuery, workspaceKey } from "../client";
import { scopedSearch, useWorkspace } from "../workspace";

/** Whether the server offers setup: a read of the state alone, asked only of someone who manages it. */
const offeredQuery = (guild: string) => ({
  queryKey: [...workspaceKey(guild), "setup-offered"],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    get<{ offered: boolean }>("/api/setup", { guild, signal }),
});

/** Sends a manager to setup while the server offers it; everyone else sees the page as it is. */
export function SetupEntry({ children }: { children: ReactNode }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const own = useQuery(profileQuery(guild));
  const query = useQuery({
    ...offeredQuery(guild),
    enabled: own.data?.settings === true,
    retry: false,
  });
  if (query.data?.offered)
    return (
      <Navigate to="/setup" search={scopedSearch(search, guild)} replace />
    );
  return children;
}
