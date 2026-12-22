import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { appsQuery, type Server as StaffServer } from "../../client";
import { useWorkspace } from "../../workspace";
import { AccountCenter, type AccountOptions } from "./center";

/** Only include grants supplied by this workspace. Use registrations solely
 * to label those choices with the member's own name and number. */
export function StaffAccount({
  servers,
  onSelect,
  children,
  ...props
}: Omit<AccountOptions, "servers" | "onServer" | "children"> & {
  servers: readonly StaffServer[];
  onSelect: (id: string) => void;
  /** Whether this person has a profile of their own here. */
  children: (registered: boolean) => ReactNode;
}) {
  const { guild } = useWorkspace();
  const apps = useQuery(appsQuery());
  const players = apps.isSuccess
    ? apps.data.apps.find((app) => app.id === "player")?.servers
    : undefined;
  const identity = players?.find((item) => item.guildId === guild)?.identity;
  return (
    <AccountCenter
      {...props}
      name={identity?.name}
      number={identity?.number}
      servers={servers.map(({ id, name, icon }) => ({
        guildId: id,
        name,
        icon: icon ?? null,
        identity: players?.find((item) => item.guildId === id)?.identity,
      }))}
      onServer={onSelect}
    >
      {children(!!identity)}
    </AccountCenter>
  );
}
