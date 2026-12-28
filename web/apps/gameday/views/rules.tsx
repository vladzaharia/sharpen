import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import type { Paint } from "../../../../packages/ui/src/paint";
import { RULEBOOK } from "../../../../src/copy";
import type { gamedayRules } from "../../../../src/team/rules/gameday";
import { appHref, get, post } from "../../../client";
import { RulebookPage } from "../../../parts/rulebook/page";
import { useTop } from "../../../shell/stage";
import { useBookLink } from "../../../team/rule-link";
import { scopedSearch, useWorkspace } from "../../../workspace";
import { useRulebookBack } from "../../rulebook-link";
import { retryRead } from "../data";
import { todayKey } from "../game-actions";
import { useOnline, type ViewProps } from "../gameday";

export const title = RULEBOOK;

/** The bar over the page takes the paint of the view. */
function Frame({ paint, children }: { paint: Paint; children: ReactNode }) {
  useTop(paint);
  return children;
}

export default function Rules({ team, guild }: ViewProps) {
  const online = useOnline();
  const { administrator } = useWorkspace();
  const link = useBookLink();
  const read = useQuery({
    queryKey: [...todayKey(guild), "rules", team.id],
    queryFn: ({ signal }) =>
      get<ReturnType<typeof gamedayRules>>("/api/gameday/rules", {
        guild,
        values: { team: team.id },
        signal,
      }),
    retry: retryRead,
    ...(link.target && { refetchOnMount: "always" as const }),
  });
  const data = useMemo(
    () =>
      read.data && {
        groups: read.data.groups,
        entries: read.data.entries.map((rule) => ({
          ...rule,
          decides: rule.league_decides === 1,
        })),
        facts: read.data.facts,
      },
    [read.data],
  );
  const search = useSearch({ strict: false });
  const from = useRulebookBack(true, team.id);
  return (
    <RulebookPage
      link={link}
      read={read}
      data={data}
      online={online}
      ask={(q, topic) =>
        post(
          "/api/team/rules/search",
          guild,
          (read.data as { csrf?: string } | undefined)?.csrf ?? "",
          { q, ...(topic && { topic }) },
        )
      }
      broken="broke"
      Frame={Frame}
      onward={
        administrator ? (
          <a
            className={buttonClass({ variant: "primary", size: "big" })}
            href={appHref(
              `/settings/teams?${new URLSearchParams({ guild, part: "rulebooks" })}`,
            )}
          >
            Choose a rulebook
          </a>
        ) : (
          <Link
            className={buttonClass({ variant: "primary", size: "big" })}
            to="/apps/gameday"
            search={scopedSearch(search, guild, { team: team.id })}
          >
            Next
          </Link>
        )
      }
      back={
        from?.label &&
        from.label !== "Settings" && (
          <Link
            to={from.to}
            params={from.params}
            search={from.search}
            replace={from.replace}
          >
            <ArrowLeft aria-hidden />
            {from.label === "game" ? "Game" : from.label}
          </Link>
        )
      }
    />
  );
}
