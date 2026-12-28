import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import type { Paint } from "../../../packages/ui/src/paint";
import { RULEBOOK } from "../../../src/copy";
import { post } from "../../client";
import { RulebookPage } from "../../parts/rulebook/page";
import { useTop } from "../../shell/stage";
import { useRuleLink } from "../../team/rule-link";
import { useWorkspace } from "../../workspace";
import { useRulebookBack } from "../rulebook-link";
import { rulesQuery } from "./api";
import { PlayerPage } from "./app";

function Frame({ paint, children }: { paint: Paint; children: ReactNode }) {
  const from = useRulebookBack(true);
  const { target, text, topic, signals } = useRuleLink();
  // Further in, the one way back is the book's own.
  const back = target || text || topic || signals ? undefined : from;
  useTop(paint);
  return (
    <PlayerPage
      title={RULEBOOK}
      sign="rules"
      back={back}
      kind="bare"
      paint={paint}
    >
      {children}
    </PlayerPage>
  );
}

/** Discord's /rules for the player. The whole book is read once, so the search works without a signal too. */
export function RulesPage() {
  const { guild } = useWorkspace();
  const link = useRuleLink();
  const read = useQuery({
    ...rulesQuery(guild, ""),
    ...(link.target && { refetchOnMount: "always" as const }),
  });
  const data = useMemo(
    () =>
      read.data && {
        groups: read.data.groups,
        entries: read.data.entries.map((rule) => ({
          ...rule,
          decides: rule.leagueDecides,
        })),
        facts: read.data.facts,
      },
    [read.data],
  );
  const from = useRulebookBack(true);
  return (
    <RulebookPage
      link={link}
      read={read}
      data={data}
      online={!read.isPaused}
      ask={(q, topic) =>
        post("/api/team/rules/search", guild, read.data?.csrf ?? "", {
          q,
          ...(topic && { topic }),
        })
      }
      Frame={Frame}
      back={
        from?.label && (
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
