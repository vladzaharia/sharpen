import { Foot } from "../../../../packages/ui/src";
import { DUTY_UNSKIP } from "../../../../src/copy";
import { Task } from "../../../shell/side";
import { clock } from "../../../team/format";
import { Button } from "../../../ui";
import { dutyName } from "../duties";
import { DutyBoard } from "./chase";
import { useDay, useNight } from "./context";
import { ourPaint } from "./parts";

/** One duty beside the page: a press on a player gives it to him. */
export function DutyTask({
  duty,
  onClose,
}: {
  duty: string | undefined;
  onClose: () => void;
}) {
  const { home, now } = useDay();
  const { duties, game } = useNight();
  const held = duties.duties?.find((one) => one.duty === duty);
  if (!held) return null;
  const locked = !held.mayEdit || now >= game.startsAt;
  return (
    <Task
      title={dutyName(held.duty)}
      paint={ourPaint(home)}
      fact={clock(game.startsAt, home.timeZone)}
      onClose={onClose}
      footer={
        <Foot>
          {held.skipped ? (
            <Button
              disabled={held.pending || locked}
              onClick={() => void duties.skip(held, false)}
            >
              {DUTY_UNSKIP}
            </Button>
          ) : (
            <Button
              variant={held.holder ? undefined : "quiet"}
              disabled={!held.holder || locked}
              onClick={() => void duties.send(held, null)}
            >
              Clear
            </Button>
          )}
        </Foot>
      }
    >
      <DutyBoard duty={held.duty} big />
    </Task>
  );
}
