import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef } from "react";
import { get, workspaceKey } from "../../../client";
import { Pending } from "../../../ui";
import { scopedSearch, useWorkspace } from "../../../workspace";

/** Whether the server offers setup: a read of the state alone, asked only of someone who manages it. */
const offeredQuery = (guild: string) => ({
  queryKey: [...workspaceKey(guild), "setup-offered"],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    get<{ offered: boolean }>("/api/setup", { guild, signal }),
});

/** Sends a manager to setup while the server offers it; everyone else sees the page as it is. */
export function SetupEntry({ children }: { children: ReactNode }) {
  const { guild, manager } = useWorkspace();
  const search = useSearch({ strict: false });
  const query = useQuery({
    ...offeredQuery(guild),
    enabled: manager,
    retry: false,
  });
  const offered =
    manager && query.isSuccess && !query.isFetching && query.data.offered;
  const navigate = useNavigate();
  const redirected = useRef("");
  useEffect(() => {
    if (!offered || redirected.current === guild) return;
    redirected.current = guild;
    void navigate({
      to: "/setup",
      search: scopedSearch(search, guild),
      replace: true,
    });
  }, [guild, navigate, offered, search]);
  return offered ? <Pending /> : children;
}
