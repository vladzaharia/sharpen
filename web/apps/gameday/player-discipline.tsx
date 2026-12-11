import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  appealSent,
  GAME_LEAGUE_DECIDES,
  GAME_NOT_SERVED,
  GAME_SERVED,
  gamesLeft,
  issueTag,
  SUSPENSIONS_TITLE,
} from "../../../src/copy";
import type { gamedayDiscipline } from "../../../src/team/gameday-captain";
import { ApiError, get } from "../../client";
import { dateLabel } from "../../team/format";
import { Badge } from "../../ui";
import { scopedSearch } from "../../workspace";
import { Jersey } from "./parts";
import { keyOf } from "./views/discipline";

type Read = ReturnType<typeof gamedayDiscipline>;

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
  const read = useQuery({
    queryKey: keyOf(guild, team),
    queryFn: ({ signal }) =>
      get<Read>("/api/gameday/discipline", {
        guild,
        values: { team },
        signal,
      }),
    retry: (count, error) => !(error instanceof ApiError) && count < 1,
  });
  const rows = (read.data?.open ?? []).filter(
    (row) => row.personId === personId,
  );
  if (!rows.length) return null;
  return (
    <section className="gd-player-discipline" aria-label="Discipline">
      <h3 className="player-group">Discipline</h3>
      <ul className="gd-player-discipline-rows">
        {rows.map((row) => {
          const next = row.matches.find((match) => !match.state);
          return (
            <li key={row.id}>
              <strong>
                {row.openEnded
                  ? "Until the league rules"
                  : `${row.served} of ${row.games}`}
                {!row.openEnded && ` · ${gamesLeft(row.remaining)}`}
              </strong>
              {next && (
                <span>
                  Next vs {next.opponent} {dateLabel(next.date)}
                </span>
              )}
              {row.matches
                .filter((match) => match.state)
                .map((match) => (
                  <span key={match.gameId}>
                    {dateLabel(match.date)} vs {match.opponent}{" "}
                    <Badge tone="neutral">
                      {STATE_WORDS[match.state ?? ""] ?? match.state}
                    </Badge>
                  </span>
                ))}
              {row.appealSentOn && (
                <span>{appealSent(dateLabel(row.appealSentOn))}</span>
              )}
            </li>
          );
        })}
      </ul>
      <Link
        className="button button--secondary"
        to="/apps/gameday/team/$view"
        params={{ view: "discipline" }}
        search={scopedSearch({}, guild, { team })}
      >
        {SUSPENSIONS_TITLE}
      </Link>
    </section>
  );
}

const SUSPENSION_KINDS = ["suspended", "suspended-elsewhere", "likely"];

/** After: the players of this game who are suspended or likely to be, and the way to the team's suspensions. */
export function GameSuspensions({
  guild,
  game,
}: {
  guild: string;
  game: {
    teamId: string;
    people: {
      id: string;
      name: string;
      number: string;
      issues: { kind: string; game?: number; of?: number | null }[];
    }[];
  };
}) {
  const rows = game.people.flatMap((person) => {
    const tags = person.issues
      .filter((issue) => SUSPENSION_KINDS.includes(issue.kind))
      .flatMap((issue) => issueTag(issue) ?? []);
    return tags.length ? [{ person, tags }] : [];
  });
  if (!rows.length) return null;
  return (
    <section className="player-section gd-after-suspensions">
      <h3 className="player-group">{SUSPENSIONS_TITLE}</h3>
      <ul className="player-rows">
        {rows.map(({ person, tags }) => (
          <li className="player-row" key={person.id}>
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
          </li>
        ))}
      </ul>
      <Link
        className="button button--secondary"
        to="/apps/gameday/team/$view"
        params={{ view: "discipline" }}
        search={scopedSearch({}, guild, { team: game.teamId })}
      >
        {SUSPENSIONS_TITLE}
      </Link>
    </section>
  );
}
