import { useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { Team } from "../src/profiles";
import { Crest, useChangeMotion } from "./brand";
import { profileQuery, workspaceKey } from "./client";
import styles from "./office-roster.css?url";
import { accessRefused } from "./query-client";
import { PageHeading } from "./ui";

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

export function RosterHeading({
  title,
  total,
  children,
}: {
  title: string;
  total?: number;
  children?: ReactNode;
}) {
  const ref = useChangeMotion<HTMLSpanElement>(total, "count");
  return (
    <PageHeading
      title={title}
      leading={
        <span ref={ref} className="roster-count" aria-hidden>
          {total?.toLocaleString("en-US")}
        </span>
      }
    >
      {children}
    </PageHeading>
  );
}

export function TeamCrest({
  team,
  displayName,
}: {
  team?: Pick<Team, "name" | "logo_emoji_id"> | null;
  displayName?: string | null;
}) {
  return team ? (
    <Crest
      team={{
        name: displayName || team.name,
        logoUrl: team.logo_emoji_id
          ? `/team-logos/${team.logo_emoji_id}.png`
          : null,
      }}
      size={22}
      decorative
    />
  ) : null;
}
