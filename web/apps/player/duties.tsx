import { useState } from "react";
import {
  Button,
  ConfirmDialog,
  Group,
  ListRow,
  RowList,
} from "../../../packages/ui/src";
import { DUTY_NAMES } from "../../../src/copy";
import { dutySign } from "../../duty-sign";
import { dutyWords, useWrite } from "./shared";

const dutyName = (duty: string) =>
  (DUTY_NAMES as Record<string, string>)[duty] ?? duty;

export type DutyRow = {
  duty: string;
  /** Who has it. Left out where only my own are listed. */
  holder?: string | null;
  mine: boolean;
  mayPass: boolean;
  mayTake?: boolean;
  version?: number;
};

/** Who brings what. Until the puck drops my own can be passed on and an open one taken. */
export function Duties({
  gameId,
  rows,
  count,
}: {
  gameId: string;
  rows: DutyRow[];
  count?: { covered: number; total: number } | null;
}) {
  const { busy, write } = useWrite();
  const [passing, setPassing] = useState<string | null>(null);
  const take = async (duty: string, version: number) => {
    // A refusal means somebody else moved first: show who has it.
    const outcome = await write(
      duty,
      "take-duty",
      { gameId, duty, version },
      { recheck: true },
    );
    if (outcome.ok) outcome.notify(`${dutyName(duty)} is yours.`);
  };
  if (!rows.length && !count?.total) return null;
  return (
    <Group
      name="Duties"
      fact={
        count?.total ? `${count.covered} of ${count.total} covered` : undefined
      }
    >
      <RowList label="Duties" cells={{ lead: true, action: true }}>
        {rows.map(({ duty, holder, mine, mayPass, mayTake, version }) => (
          <ListRow
            key={duty}
            item={duty}
            lead={dutySign(duty)}
            name={
              mine
                ? dutyWords(duty)
                : holder
                  ? `${dutyName(duty)}, ${holder}`
                  : dutyName(duty)
            }
            badge={!mine && !holder ? "Open" : undefined}
            action={
              mine && mayPass ? (
                <Button
                  aria-label={`Can’t do it, ${dutyName(duty)}`}
                  disabled={busy !== null}
                  onClick={() => setPassing(duty)}
                >
                  Can’t do it
                </Button>
              ) : mayTake ? (
                <Button
                  aria-label={`Take ${dutyName(duty).toLowerCase()}`}
                  disabled={busy !== null}
                  onClick={() => void take(duty, version ?? 0)}
                >
                  Take
                </Button>
              ) : undefined
            }
          />
        ))}
      </RowList>
      {passing && (
        <ConfirmDialog
          title={`Can’t do ${dutyName(passing).toLowerCase()}?`}
          confirm="Can’t do it"
          cancel="Keep duty"
          onClose={() => setPassing(null)}
          onConfirm={async () => {
            const duty = passing;
            setPassing(null);
            const outcome = await write(duty, "cant-do-it", {
              gameId,
              duty,
            });
            if (outcome.ok) outcome.notify(`${dutyName(duty)} passed.`);
          }}
        />
      )}
    </Group>
  );
}
