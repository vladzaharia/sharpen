import { CalendarX, Ticket } from "lucide-react";
import { Choice, ListRow, RowList } from "../../../packages/ui/src";
import type { TeamEvent } from "./api";
import { useNeedsSignal } from "./next/signal";
import { rinkClock } from "./next/words";
import { TIMED } from "./rows";
import { ANSWER_WORDS, useEventAnswerer } from "./shared";

/** A team event of the same night, and the answer to it. */
export function AfterEvent({
  event,
  zone: own,
  now,
}: {
  event: TeamEvent;
  zone: string;
  now: number;
}) {
  const zone = event.timeZone ?? own;
  const { value, busy, answer } = useEventAnswerer(event, zone);
  const noSignal = useNeedsSignal("Your answer needs a signal");
  return (
    <div className="stride-after">
      <RowList label={event.title} cells={TIMED}>
        <ListRow
          lead={
            event.cancelled ? <CalendarX aria-hidden /> : <Ticket aria-hidden />
          }
          name={event.title}
          meta={event.place || undefined}
          badge={event.cancelled ? "Cancelled" : undefined}
          fact={rinkClock(event.startsAt, zone)}
        />
      </RowList>
      {event.canAnswer && !event.cancelled && event.endsAt > now && (
        <Choice
          answer
          label={`Your answer for ${event.title}`}
          options={(["in", "maybe", "out"] as const).map((status) => ({
            value: status,
            label: ANSWER_WORDS[status],
          }))}
          value={value}
          pending={busy ? value : null}
          blocked={noSignal}
          onChange={(status) => void answer(status)}
        />
      )}
    </div>
  );
}
