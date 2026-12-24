import { Temporal } from "@js-temporal/polyfill";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  APPEAL_RECORD,
  APPEAL_RECORD_CONFIRM,
  appealSent,
  gamesLeft,
  inTwelveMonths,
  MAJORS,
  SUSPENSIONS,
  THREE_PENALTY_GAMES,
} from "../src/copy";
import type { OwnDiscipline, OwnSuspension } from "../src/team/discipline-own";
import { DEFAULT_TIMEZONE } from "../src/zones";
import { AppealDeadline } from "./appeal-deadline";
import { type ProfileContext, profileQuery } from "./client";
import { type ServerClock, useRinkDay } from "./session-clock";
import { dateLabel } from "./team/format";
import { Button, ConfirmDialog, when } from "./ui";
import { useWrite } from "./use-write";

/** Both personal routes show the same rulings and confirm the exact version on screen. */
export function DisciplineRecords({
  person,
  busy,
  save,
  displayTime,
}: {
  person: {
    discipline?: OwnDiscipline | null;
    timeZone?: string;
    serverClock?: ServerClock;
  };
  busy: boolean;
  save: (row: OwnSuspension) => Promise<void>;
  displayTime: (startsAt: number, zone: string) => string;
}) {
  const [recording, setRecording] = useState<OwnSuspension | null>(null);
  const [failure, setFailure] = useState<Error | null>(null);
  const found = person.discipline;
  const zone = person.timeZone ?? DEFAULT_TIMEZONE;
  const today = useRinkDay(zone, person.serverClock);
  if (!found) return null;
  const { suspensions, next, threePenalty, majors } = found;
  const changed =
    recording &&
    !suspensions.some(
      (row) =>
        row.id === recording.id &&
        row.version === recording.version &&
        row.appealable &&
        !row.appealSentOn,
    );
  return (
    <section
      className="profile-panel profile-rulings"
      data-active={suspensions.length > 0 || undefined}
    >
      <h2>{SUSPENSIONS}</h2>
      <ul className="profile-list profile-discipline">
        {suspensions.map((row) => (
          <li key={row.id} className="profile-line">
            <Ruling row={row} today={today} />
            {row.appealable && !row.appealSentOn && (
              <Button
                variant="primary"
                disabled={busy}
                onClick={() => {
                  setFailure(null);
                  setRecording(row);
                }}
              >
                {APPEAL_RECORD}
              </Button>
            )}
          </li>
        ))}
        {next && (
          <li className="profile-line">
            <b>
              {next.teamName} vs {next.opponent}
            </b>
            <span>{displayTime(next.startsAt, zone)}</span>
          </li>
        )}
        <li className="profile-line">
          <span>{inTwelveMonths(THREE_PENALTY_GAMES)}</span>
          <b>{threePenalty}</b>
        </li>
        <li className="profile-line">
          <span>{inTwelveMonths(MAJORS)}</span>
          <b>{majors}</b>
        </li>
      </ul>
      {recording && (
        <ConfirmDialog
          title={APPEAL_RECORD}
          confirm={APPEAL_RECORD_CONFIRM}
          onClose={() => setRecording(null)}
          busy={busy}
          disabled={!!changed}
          error={changed ? null : failure}
          onConfirm={async () => {
            if (changed || busy) return;
            setFailure(null);
            try {
              await save(recording);
              setRecording(null);
            } catch (error) {
              setFailure(
                error instanceof Error
                  ? error
                  : new Error("Couldn’t record the appeal."),
              );
            }
          }}
        >
          <Ruling row={recording} today={today} />
          <p>
            {changed
              ? "The ruling changed. Review it again."
              : "Have you already sent your appeal to the league?"}
          </p>
        </ConfirmDialog>
      )}
    </section>
  );
}

function Ruling({ row, today }: { row: OwnSuspension; today: string }) {
  return (
    <div className="profile-ruling">
      <b>
        {gamesLeft(row.left)}
        {row.teamName ? ` · ${row.teamName}` : null}
      </b>
      {row.appealSentOn ? (
        <span>
          {appealSent(
            dateLabel(
              row.appealSentOn,
              Temporal.Now.plainDateISO(DEFAULT_TIMEZONE),
            ),
          )}
        </span>
      ) : row.appealable && row.appealDeadline ? (
        <AppealDeadline deadline={row.appealDeadline} today={today} />
      ) : null}
    </div>
  );
}

export function DisciplinePanel({ data }: { data: ProfileContext }) {
  const client = useQueryClient();
  const write = useWrite(data.guildId, data.csrf, "team");
  return (
    <DisciplineRecords
      person={data}
      busy={write.isPending}
      displayTime={when}
      save={async ({ id, version }) => {
        try {
          await write.mutateAsync({
            action: "susp-appeal",
            id,
            expectedVersion: version,
          });
        } catch (err) {
          await client.invalidateQueries({
            queryKey: profileQuery(data.guildId).queryKey,
          });
          throw err;
        }
      }}
    />
  );
}
