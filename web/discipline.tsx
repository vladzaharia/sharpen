import { gamesLeft } from "../src/copy";
import type { ProfileContext } from "./client";
import { Badge, Button, Panel, toast, when } from "./ui";
import { useWrite } from "./use-write";

const day = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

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
                <Badge>Appeal sent {day(row.appealSentOn)}</Badge>
              ) : (
                <span className="actions">
                  {row.appealDeadline && (
                    <span className="discipline-meta">
                      Appeal by {day(row.appealDeadline)}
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
          <span>3-penalty games, 12 months</span>
          <span>{threePenalty}</span>
        </li>
        <li>
          <span>Majors, 12 months</span>
          <span>{majors}</span>
        </li>
      </ul>
    </Panel>
  );
}
