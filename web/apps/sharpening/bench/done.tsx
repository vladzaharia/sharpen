import { useQuery } from "@tanstack/react-query";
import { useSearch } from "@tanstack/react-router";
import { CalendarClock, ChevronRight, CircleDot } from "lucide-react";
import {
  Action,
  Actions,
  Button,
  Plate,
  Poster,
} from "../../../../packages/ui/src";
import { media } from "../../../../packages/ui/src/tokens";
import { wearOf } from "../../../../packages/ui/src/wear";
import { passes, WALK_IN } from "../../../../src/copy";
import { hollowLabel } from "../../../../src/hollows";
import { dashboardQuery, type EventRoster } from "../../../client";
import { grindPaths } from "../../../routes";
import { useMedia } from "../../../shell/standing";
import { scopedSearch, useWorkspace } from "../../../workspace";
import { finishedWork, sessionPeople, slotWord } from "../jobs";
import { byCut, life } from "../stock";
import { RingLife } from "../stock-parts";
import { inches } from "./art";
import { useBenchState } from "./context";
import { ScanAct } from "./pair";
import { Way } from "./sessions";
import { Bare } from "./state";

/** Scan, the rings and another session: what stands beside Walk-in when no pair waits. */
function Beside() {
  const bench = useBenchState();
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <Actions className="grind-bench__glove">
      <ScanAct />
      <Way
        to={grindPaths.hollows}
        search={scopedSearch(search, guild)}
        sign={CircleDot}
      >
        Hollows
      </Way>
      <Action sign={<CalendarClock aria-hidden />} onClick={bench.onSwitch}>
        Session
      </Action>
    </Actions>
  );
}

const AddWalkIn = () => {
  const bench = useBenchState();
  return (
    <Button
      variant="primary"
      size="big"
      wide
      className="grind-bench__done"
      data-tour="grind-empty-walk"
      disabled={!bench.canWork || !!bench.fault}
      onClick={bench.add}
    >
      {WALK_IN}
    </Button>
  );
};

export function EmptyBody() {
  const bench = useBenchState();
  return (
    <>
      {bench.fault}
      <Bare lines={["No bookings"]}>
        <AddWalkIn />
        <Beside />
      </Bare>
    </>
  );
}

/** The rings this session's pairs went over, with what is left on each. */
function Spent({ used }: { used: string[] }) {
  const { guild } = useWorkspace();
  const { data } = useQuery(dashboardQuery(guild));
  const rings = data?.hollows.filter(({ id }) => used.includes(id)).sort(byCut);
  if (!data || !rings?.length) return null;
  return (
    <ul className="grind-bench__spent" aria-label="Rings">
      {rings.map((ring) => (
        <li key={ring.id} data-wear={wearOf(ring.id)}>
          <RingLife ring={ring} settings={data.settings} figures />
          <b>
            <span className="sr-only">{hollowLabel(ring.id)}, </span>
            {life(ring, data.settings).left} left
          </b>
        </li>
      ))}
    </ul>
  );
}

export function DoneBody({ event }: { event: EventRoster }) {
  const bench = useBenchState();
  const work = finishedWork(event);
  // Only there is the room for them; the page of the rings is a press away.
  const wide = useMedia(media.three);
  const waiting = event.order.length;
  return (
    <div className="grind-bench__finished">
      {bench.fault}
      <div className="grind-bench__say" data-tour="grind-done">
        <Poster
          as="p"
          lines={
            waiting
              ? [`${work.length}/${work.length + waiting}`]
              : ["All pairs done"]
          }
          cap={waiting ? 0.19 : 0.16}
        />
      </div>
      <ul className="grind-bench__rows" data-tour="grind-reviewed-filter">
        {work.map((item, index) => (
          <li
            key={`${item.player}-${item.at}`}
            data-wear={wearOf(`${item.player}-${item.at}`)}
          >
            <button
              type="button"
              data-tour={index ? undefined : "grind-open-receipt"}
              onClick={() => bench.details(item.player)}
            >
              <Plate
                number={item.number}
                name={item.name}
                letter={item.letter}
              />
              <span>
                <strong>{item.name}</strong>
                <small>
                  {[
                    item.passes && passes(item.passes),
                    item.was && `was ${inches(item.was)}`,
                    !item.booked && WALK_IN,
                    slotWord(
                      event,
                      { ...item, user_id: item.player },
                      sessionPeople(event),
                    ),
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </small>
              </span>
              <b data-plain={item.sharpened ? undefined : ""}>
                {item.sharpened ? inches(item.hollow) : "Not sharpened"}
              </b>
              <ChevronRight className="grind-bench__opens" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      <div className="grind-bench__ways">
        <AddWalkIn />
        <Beside />
      </div>
      {wide && (
        <Spent
          used={work.flatMap((item) => (item.sharpened ? item.hollow : []))}
        />
      )}
    </div>
  );
}
