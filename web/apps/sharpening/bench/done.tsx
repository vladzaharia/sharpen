import { useSearch } from "@tanstack/react-router";
import { CircleDot, RefreshCw } from "lucide-react";
import {
  Action,
  Actions,
  Button,
  Plate,
  Poster,
} from "../../../../packages/ui/src";
import { cycles, pairs, passes, WALK_IN } from "../../../../src/copy";
import { sessionReview } from "../../../../src/sharpening/work";
import type { EventRoster, Hollow } from "../../../client";
import { grindPaths } from "../../../routes";
import { Touches } from "../../../shell/side";
import { RingImage } from "../../../ui";
import { scopedSearch, useWorkspace } from "../../../workspace";
import { finishedWork } from "../jobs";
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
        Rings
      </Way>
      <Action sign={<RefreshCw aria-hidden />} onClick={bench.onSwitch}>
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
      <Bare lines={["No", "bookings"]}>
        <AddWalkIn />
        <Beside />
      </Bare>
    </>
  );
}

export function DoneBody({ event }: { event: EventRoster }) {
  const bench = useBenchState();
  const work = finishedWork(event);
  const waiting = event.order.length;
  return (
    <div className="grind-bench__finished">
      {bench.fault}
      <div className="grind-bench__say">
        <Poster
          as="p"
          lines={
            waiting
              ? [`${work.length}/${work.length + waiting}`]
              : ["All pairs", "done"]
          }
          cap={waiting ? 0.19 : 0.16}
        />
      </div>
      <ul className="grind-bench__rows" data-tour="grind-reviewed-filter">
        {work.map((item, index) => (
          <li key={`${item.player}-${item.at}`}>
            <button
              type="button"
              data-tour={index ? undefined : "grind-open-receipt"}
              onClick={() => bench.details(item.player)}
            >
              <Plate number={item.number} />
              <span>
                <strong>{item.name}</strong>
                <small>
                  {[
                    item.passes && passes(item.passes),
                    item.was && `was ${inches(item.was)}`,
                    !item.booked && WALK_IN,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </small>
              </span>
              <b data-plain={item.sharpened ? undefined : ""}>
                {item.sharpened ? inches(item.hollow) : "Not sharpened"}
              </b>
            </button>
          </li>
        ))}
      </ul>
      <div className="grind-bench__ways">
        <AddWalkIn />
        <Beside />
      </div>
    </div>
  );
}

/** What the rings have done in this session, beside the bench. */
export function RingsTonight({ event }: { event: EventRoster }) {
  const review = sessionReview(event);
  return (
    <Touches
      of="rings"
      title="Rings tonight"
      fact={
        !!review.pairs &&
        `${pairs(review.pairs)}, ${cycles(review.cycles ?? 0)}`
      }
    >
      {review.rings.length ? (
        <ul className="grind-bench__rings">
          {review.rings.map((ring) => (
            <li key={ring.hollow}>
              <RingImage ring={{ id: ring.hollow } as Hollow} size={48} />
              <span>
                <strong>{inches(ring.hollow)}</strong>
                {ring.entries
                  .map((entry) =>
                    entry.passes
                      ? `${entry.name} ${passes(entry.passes)}`
                      : entry.name,
                  )
                  .join(", ")}
              </span>
              {ring.cycles != null && <b>{cycles(ring.cycles)}</b>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="grind-bench__none">Nothing sharpened yet</p>
      )}
    </Touches>
  );
}
