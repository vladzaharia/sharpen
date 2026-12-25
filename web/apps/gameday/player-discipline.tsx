import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { wearOf } from "../../../packages/ui/src/wear";
import {
  appealSent,
  GAME_LEAGUE_DECIDES,
  GAME_NOT_SERVED,
  GAME_SERVED,
  gamesLeft,
  issueTag,
  SUSPENSIONS,
} from "../../../src/copy";
import { today } from "../../../src/core/game-clock";
import { dateLabel } from "../../team/format";
import { Badge } from "../../ui";
import { scopedSearch } from "../../workspace";
import {
  type AlertOp,
  type Need,
  needsOf,
  pendingKeys,
  type Snapshot,
} from "./alerts-model";
import { disciplineQuery } from "./data";
import type { Game } from "./ops";
import { Jersey } from "./parts";
import { ReviewButtons, ReviewSheet } from "./review-form";

const STATE_WORDS: Record<string, string> = {
  served: GAME_SERVED,
  "not-served": GAME_NOT_SERVED,
  "league-decides": GAME_LEAGUE_DECIDES,
};

/** A player's suspension as the sheet shows it: its length, the games it covers and the appeal. Nothing when they have none. */
export function PlayerDiscipline({
  guild,
  team,
  personId,
}: {
  guild: string;
  team: string;
  personId: string;
}) {
  const scope = useSearch({ strict: false });
  const read = useQuery(disciplineQuery(guild, team));
  const rows = (read.data?.open ?? []).filter(
    (row) => row.personId === personId,
  );
  if (!rows.length) return null;
  return (
    <section className="gd-player-discipline" aria-label={SUSPENSIONS}>
      <h3 className="player-group">{SUSPENSIONS}</h3>
      <ul className="gd-player-discipline-rows">
        {rows.map((row) => {
          const next = row.matches.find((match) => !match.state);
          return (
            <li key={row.id} data-wear={wearOf(row.id)}>
              <strong>
                {row.openEnded
                  ? "Until the league decides"
                  : `${row.served} of ${row.games}`}
                {!row.openEnded && ` · ${gamesLeft(row.remaining)}`}
              </strong>
              {next && (
                <span>
                  Next vs {next.opponent} {dateLabel(next.date, today())}
                </span>
              )}
              {row.matches
                .filter((match) => match.state)
                .map((match) => (
                  <span key={match.gameId}>
                    {dateLabel(match.date, today())} vs {match.opponent}{" "}
                    <Badge tone="neutral">
                      {STATE_WORDS[match.state ?? ""] ?? match.state}
                    </Badge>
                  </span>
                ))}
              {row.appealSentOn && (
                <span>{appealSent(dateLabel(row.appealSentOn, today()))}</span>
              )}
            </li>
          );
        })}
      </ul>
      <Link
        className="button button--secondary"
        to="/apps/gameday/team/$view"
        params={{ view: "discipline" }}
        search={scopedSearch(scope, guild, { team })}
      >
        {SUSPENSIONS}
      </Link>
    </section>
  );
}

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
