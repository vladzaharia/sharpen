import {
  appealBy,
  appealSent,
  gamesLeft,
  inTwelveMonths,
  MAJORS,
  THREE_PENALTY_GAMES,
} from "../src/copy";
import type { ProfileContext } from "./client";
import { dateLabel } from "./team/format";
import { Button, Panel, toast, when } from "./ui";
import { useWrite } from "./use-write";

/** The member's own suspensions, next covered game and 12-month counts. */
export function DisciplinePanel({
  data,
}: {
  data: ProfileContext & {
    discipline: NonNullable<ProfileContext["discipline"]>;
  };
}) {
  const { suspensions, next, threePenalty, majors } = data.discipline;
  const write = useWrite(data.guildId, data.csrf, "team");
  const sendAppeal = (id: string, expectedVersion: number) =>
    write
      .mutateAsync({ action: "susp-appeal", id, expectedVersion })
      .catch((error: unknown) =>
        toast(
          error instanceof Error ? error.message : "Unable to save.",
          "error",
        ),
      );
  return (
    <Panel title="Discipline">
      <ul className="discipline-list">
        {suspensions.map((row) => (
          <li key={row.id}>
            <span>
              {gamesLeft(row.left)}
              {row.teamName ? ` · ${row.teamName}` : ""}
            </span>
            {row.appealable &&
              (row.appealSentOn ? (
                <span className="discipline-meta">
                  {appealSent(dateLabel(row.appealSentOn))}
                </span>
              ) : (
                <span className="actions">
                  {row.appealDeadline && (
                    <span className="discipline-meta">
                      {appealBy(dateLabel(row.appealDeadline))}
                    </span>
                  )}
                  <Button
                    disabled={write.isPending}
                    onClick={() => void sendAppeal(row.id, row.version)}
                  >
                    Appeal sent
                  </Button>
                </span>
              ))}
          </li>
        ))}
        {next && (
          <li>
            <span>
              {next.teamName} vs {next.opponent}
            </span>
            <span className="discipline-meta">
              {when(next.startsAt, data.timeZone)}
            </span>
          </li>
        )}
        <li>
          <span>{inTwelveMonths(THREE_PENALTY_GAMES)}</span>
          <span>{threePenalty}</span>
        </li>
        <li>
          <span>{inTwelveMonths(MAJORS)}</span>
          <span>{majors}</span>
        </li>
      </ul>
    </Panel>
  );
}
