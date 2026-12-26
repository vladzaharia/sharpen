import { Link, useSearch } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { wearOf } from "../../../packages/ui/src/wear";
import { issueTag, SUSPENSIONS } from "../../../src/copy";
import { Badge } from "../../ui";
import { scopedSearch } from "../../workspace";
import {
  type AlertOp,
  type Need,
  needsOf,
  pendingKeys,
  type Snapshot,
} from "./alerts-model";
import type { Game } from "./ops";
import { Jersey } from "./parts";
import { ReviewButtons, ReviewSheet } from "./review-form";

const SUSPENSION_KINDS = ["suspended", "suspended-elsewhere", "likely"];

/** After: the players of this game who are suspended or likely to be, and the way to the team's suspensions. */
export function GameSuspensions({
  guild,
  game,
  online,
  ops,
  send,
}: {
  guild: string;
  game: Snapshot & Pick<Game, "teamId" | "people">;
  online: boolean;
  /** The changes still waiting to be sent. */
  ops: Parameters<typeof pendingKeys>[0];
  send: (payload: AlertOp) => unknown;
}) {
  const scope = useSearch({ strict: false });
  const [ask, setAsk] = useState<{
    need: Need;
    decision: "apply" | "keep";
  } | null>(null);
  const needs = needsOf(game);
  const waiting = pendingKeys(ops, game.id);
  const rows = game.people.flatMap((person) => {
    const tags = person.issues
      .filter((issue) => SUSPENSION_KINDS.includes(issue.kind))
      .flatMap((issue) => issueTag(issue) ?? []);
    return tags.length ? [{ person, tags }] : [];
  });
  if (!rows.length) return null;
  return (
    <section className="player-section gd-after-suspensions">
      <h3 className="player-group">
        <Link
          to="/apps/gameday/team/$view"
          params={{ view: "discipline" }}
          search={scopedSearch(scope, guild, { team: game.teamId })}
        >
          {SUSPENSIONS}
          <ChevronRight aria-hidden />
        </Link>
      </h3>
      <ul className="player-rows">
        {rows.map(({ person, tags }) => {
          const review = game.reviews?.find(
            ({ personId }) => personId === person.id,
          );
          const need = needs.find(({ key }) => key === `review:${review?.id}`);
          return (
            <li
              className="player-row"
              key={person.id}
              data-wear={wearOf(person.id)}
            >
              <span className="player-row-label">
                <Jersey number={person.number} />
                <span className="player-name">
                  <strong>{person.name}</strong>
                </span>
                {tags.map((tag) => (
                  <Badge key={tag.text} tone={tag.tone}>
                    {tag.text}
                  </Badge>
                ))}
              </span>
              {need && (
                <span className="gd-after-suspensions__answers">
                  <ReviewButtons
                    disabled={!online || waiting.has(need.key)}
                    onAsk={(decision) => setAsk({ need, decision })}
                  />
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {ask && (
        <ReviewSheet
          game={game}
          need={ask.need}
          decision={ask.decision}
          onSend={(_need, payload) => void send(payload)}
          onClose={() => setAsk(null)}
        />
      )}
    </section>
  );
}
