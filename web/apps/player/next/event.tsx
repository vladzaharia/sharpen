import { CalendarDays, MapPin, Users } from "lucide-react";
import {
  Actions,
  Choice,
  Facts,
  Foot,
  Poster,
} from "../../../../packages/ui/src";
import type { Turn } from "../../../shell/next";
import { eventCountsWords } from "../../calendar/event-overview";
import { ANSWER_WORDS, useEventAnswerer } from "../shared";
import { type Home, type JobOf, type Look, useHome } from "./context";
import { DirectionsAction, Face, LaterAction } from "./parts";
import { useNeedsSignal } from "./signal";
import { dayWord } from "./words";

const zoneOf = ({ event }: JobOf<"event">, { data }: Home) =>
  event.timeZone ?? data.timeZone;

export function eventLook(job: JobOf<"event">, home: Home): Look {
  const { event } = job;
  const zone = zoneOf(job, home);
  const sign = <CalendarDays aria-hidden />;
  return {
    paint: "snow",
    shut: {
      sign,
      name: `${event.title}, in or out?`,
      fact: dayWord(event.startsAt, home.now, zone),
    },
    opened: {
      sign,
      name: event.title,
      fact: <Face at={event.startsAt} zone={zone} word={event.teamName} />,
    },
  };
}

export function EventBody({ job, turn }: { job: JobOf<"event">; turn: Turn }) {
  const home = useHome();
  const { event } = job;
  const { value, counts, busy, answer } = useEventAnswerer(event);
  const noSignal = useNeedsSignal("Your answer needs a signal");
  const who = eventCountsWords(counts);
  return (
    <>
      <Poster
        lede="In or out?"
        lines={[dayWord(event.startsAt, home.now, zoneOf(job, home))]}
      />
      <Facts
        items={[
          ...(event.place ? [{ icon: MapPin, text: event.place }] : []),
          ...(who ? [{ icon: Users, text: who }] : []),
        ]}
      />
      {event.note && <p className="stride-next__note">{event.note}</p>}
      <Foot className="stride-next__foot">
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
        <Actions>
          <LaterAction {...turn} />
          <DirectionsAction rink={event.place} />
        </Actions>
      </Foot>
    </>
  );
}
