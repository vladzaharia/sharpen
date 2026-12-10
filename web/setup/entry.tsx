import { useQuery } from "@tanstack/react-query";
import { Navigate, useSearch } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { scopedSearch, useWorkspace } from "../workspace";
import { setupQuery } from "./data";

/** Sends a manager to setup while the server offers it; everyone else sees the page as it is. */
export function SetupEntry({ children }: { children: ReactNode }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const query = useQuery({ ...setupQuery(guild), retry: false });
  if (query.data?.offered)
    return (
      <Navigate to="/setup" search={scopedSearch(search, guild)} replace />
    );
  return children;
}
