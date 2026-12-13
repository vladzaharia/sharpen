import {
  appealSent,
  gamesLeft,
  inTwelveMonths,
  MAJORS,
  THREE_PENALTY_GAMES,
} from "../src/copy";
import { AppealDeadline } from "./appeal-deadline";
import type { ProfileContext } from "./client";
import { ListRow, RowList } from "./list";
import { useRinkDay } from "./session-clock";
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
  const today = useRinkDay(data.timeZone, data.serverClock);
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
      {suspensions.length > 0 && (
        <RowList label="Suspensions" cells={{ action: true }}>
          {suspensions.map((row) => {
            const appeal =
              row.appealable &&
              (row.appealSentOn ? (
                appealSent(dateLabel(row.appealSentOn))
              ) : row.appealDeadline ? (
                <AppealDeadline deadline={row.appealDeadline} today={today} />
              ) : null);
            return (
              <ListRow
                key={row.id}
                name={gamesLeft(row.left)}
                meta={
                  row.teamName && appeal ? (
                    <>
                      {row.teamName} · {appeal}
                    </>
                  ) : (
                    row.teamName || appeal
                  )
                }
                action={
                  row.appealable &&
                  !row.appealSentOn && (
                    <Button
                      disabled={write.isPending}
                      onClick={() => void sendAppeal(row.id, row.version)}
                    >
                      Appeal sent
                    </Button>
                  )
                }
              />
            );
          })}
        </RowList>
      )}
      <div className="record-list">
        {next && (
          <div className="record">
            <span className="record-label">
              <strong>
                {next.teamName} vs {next.opponent}
              </strong>
              <span>{when(next.startsAt, data.timeZone)}</span>
            </span>
          </div>
        )}
        <div className="record">
          <span className="record-label">
            {inTwelveMonths(THREE_PENALTY_GAMES)}
          </span>
          <strong>{threePenalty}</strong>
        </div>
        <div className="record">
          <span className="record-label">{inTwelveMonths(MAJORS)}</span>
          <strong>{majors}</strong>
        </div>
      </div>
    </Panel>
  );
}
