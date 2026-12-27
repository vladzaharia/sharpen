import { useQueryClient } from "@tanstack/react-query";
import { profileQuery, workspaceKey } from "./client";
import styles from "./office-roster.css?url";
import { accessRefused } from "./query-client";

/** Retire the refused page, including any other filters, before verifying current grants. */
export function useRosterDenial(guild: string, resource: string) {
  const client = useQueryClient();
  return (error: unknown) => {
    if (!accessRefused(error)) return false;
    void client.resetQueries({ queryKey: [...workspaceKey(guild), resource] });
    void client.invalidateQueries({ queryKey: profileQuery(guild).queryKey });
    return true;
  };
}

export function RosterStyles() {
  return <link rel="stylesheet" href={styles} precedence="office-roster" />;
}
