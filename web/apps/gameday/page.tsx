import { Link } from "@tanstack/react-router";
import type { ComponentProps } from "react";
import { useWorkspace } from "../../workspace";
import { OldPage } from "../frame";
import type { GameBack } from "../shell";
import type { Today } from "./ops";

/** A page of Rally from before the redesign, with the team it shows. */
export function RallyPage({
  team,
  back,
  className = "",
  ...page
}: Omit<ComponentProps<typeof OldPage>, "team" | "back"> & {
  team?: Today["teams"][number];
  back?: GameBack;
}) {
  const { guild: guildId } = useWorkspace();
  return (
    <OldPage
      {...page}
      team={team && { ...team, guildId }}
      className={`rally-page ${className}`}
      back={
        back &&
        ((icon) => (
          <Link
            className="button button--quiet old-page__back"
            to={back.to}
            params={back.params}
            search={back.search}
            replace={back.replace}
          >
            {icon} {back.label ? `Back to ${back.label}` : "Back"}
          </Link>
        ))
      }
    />
  );
}
