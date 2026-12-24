import { Temporal } from "@js-temporal/polyfill";
import { Ban } from "lucide-react";
import { useState } from "react";
import {
  Button,
  ConfirmDialog,
  Crest,
  Group,
  ListRow,
  Notice,
  RowList,
} from "../../../packages/ui/src";
import {
  APPEAL_RECORD,
  APPEAL_RECORD_CONFIRM,
  appealDeadlineStatus,
  appealSent,
  gamesLeft,
  SUSPENDED,
} from "../../../src/copy";
import type { OwnSuspension } from "../../../src/team/discipline-own";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { useRinkDay } from "../../session-clock";
import { dateLabel } from "../../team/format";
import type { PlayerMe, Read } from "./api";
import { GameDetailsLink } from "./game-link";
import { useNeedsSignal } from "./next/signal";
import { dateShort, plural, useProfileWrite } from "./shared";

const open = (row: OwnSuspension) => row.appealable && !row.appealSentOn;

/** My rulings, and the one appeal I may record for each. */
export function useSuspension(person: Read<PlayerMe>) {
  const { busy, write, reload } = useProfileWrite();
  const blocked = useNeedsSignal("Recording an appeal needs a signal.");
  const [recording, setRecording] = useState<OwnSuspension | null>(null);
  const [failure, setFailure] = useState<Error | null>(null);
  const [fetching, setFetching] = useState(false);
  const rows = person.discipline?.suspensions ?? [];
  const zone = person.timeZone ?? DEFAULT_TIMEZONE;
  const today = useRinkDay(zone, person.serverClock);
  // Only the ruling that was read can be answered.
  const changed =
    !!recording &&
    !rows.some(
      (row) =>
        row.id === recording.id &&
        row.version === recording.version &&
        open(row),
    );
  const working = busy !== null || fetching;
  const record = (row: OwnSuspension) => {
    setFailure(null);
    setRecording(row);
  };
  const again = async () => {
    setFetching(true);
    try {
      await reload();
    } finally {
      setFetching(false);
    }
    setFailure(null);
    setRecording(
      (was) => rows.find((row) => row.id === was?.id && open(row)) ?? null,
    );
  };
  const save = async () => {
    if (!recording || working) return;
    if (changed) return again();
    setFailure(null);
    const outcome = await write(
      recording.id,
      "appeal",
      { id: recording.id, expectedVersion: recording.version },
      {
        waitForRead: true,
        saysChanged: true,
        inlineFailure: true,
        recheck: true,
      },
    );
    if (outcome.ok) setRecording(null);
    else setFailure(new Error(outcome.message));
  };
  const dialog = recording && (
    <ConfirmDialog
      title="Record your appeal?"
      confirm={changed ? "Refresh" : APPEAL_RECORD_CONFIRM}
      onClose={() => setRecording(null)}
      busy={working}
      error={changed ? null : failure}
      onConfirm={save}
    >
      {changed ? (
        <Notice tone="warning">The ruling changed. Review it again.</Notice>
      ) : (
        <p>Have you already sent your appeal to the league?</p>
      )}
      <p>
        {[gamesLeft(recording.left), recording.teamName]
          .filter(Boolean)
          .join(", ")}
      </p>
    </ConfirmDialog>
  );
  return { rows, today, zone, record, working, blocked, dialog };
}
type Suspension = ReturnType<typeof useSuspension>;

/** Over the card: what holds, and what can be done. */
export function SuspendedStrip({ mine }: { mine: Suspension }) {
  const next = mine.rows.find(open);
  // The games are those of the ruling the button appeals.
  const row = next ?? mine.rows[0];
  if (!row) return null;
  return (
    <div className="stride-season__trouble" role="note">
      <Ban aria-hidden />
      <span>
        {row.left === null
          ? SUSPENDED
          : `${SUSPENDED} ${plural(row.left, "game")}`}
      </span>
      {next && (
        <button
          type="button"
          disabled={mine.working || !!mine.blocked}
          onClick={() => mine.record(next)}
        >
          {APPEAL_RECORD}
        </button>
      )}
    </div>
  );
}

export function Suspended({
  mine,
  person,
}: {
  mine: Suspension;
  person: Read<PlayerMe>;
}) {
  const next = person.discipline?.next;
  if (!mine.rows.length) return null;
  return (
    <>
      {mine.rows.map((row) => {
        const team = person.teams.find(({ name }) => name === row.teamName);
        const deadline =
          open(row) && row.appealDeadline
            ? appealDeadlineStatus(row.appealDeadline, mine.today)
            : null;
        return (
          <Group key={row.id} name={SUSPENDED} fact={gamesLeft(row.left)}>
            {(row.teamName || row.appealSentOn || deadline) && (
              <div className="stride-season__quiet">
                <RowList label={SUSPENDED} cells={{ lead: true, fact: true }}>
                  <ListRow
                    lead={
                      row.teamName && (
                        <Crest
                          team={{
                            name: row.teamName,
                            logoUrl: team?.logo,
                            colour: team?.color,
                          }}
                          size={32}
                          decorative
                        />
                      )
                    }
                    name={
                      row.teamName ??
                      (row.appealSentOn ? "Appeal" : APPEAL_RECORD)
                    }
                    fact={
                      row.appealSentOn ? (
                        appealSent(
                          dateLabel(
                            row.appealSentOn,
                            Temporal.Now.plainDateISO(DEFAULT_TIMEZONE),
                          ),
                        )
                      ) : deadline ? (
                        <span
                          className={
                            deadline.passed ? undefined : "stride-season__warn"
                          }
                        >
                          {deadline.label}
                        </span>
                      ) : undefined
                    }
                  />
                </RowList>
              </div>
            )}
            {open(row) && (
              <Button
                variant="primary"
                wide
                disabled={mine.working}
                blocked={mine.blocked}
                onClick={() => mine.record(row)}
              >
                {APPEAL_RECORD}
              </Button>
            )}
          </Group>
        );
      })}
      {next && (
        <Group name="Next game you sit out">
          <RowList label="Next game you sit out" cells={{ fact: true }}>
            <ListRow
              open={
                <GameDetailsLink origin="profile" gameId={next.gameId}>
                  {null}
                </GameDetailsLink>
              }
              name={`${next.teamName} vs ${next.opponent}`}
              fact={dateShort(next.startsAt, mine.zone)}
            />
          </RowList>
        </Group>
      )}
    </>
  );
}
