import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { trainingPosition } from "../../../src/team/coaching/practice-reads";
import { useWorkspace } from "../../workspace";
import { honeQuery } from "../hone/data";
import { HoneLink } from "../hone/entry";
import { DrillPreview } from "../hone/lesson/preview";
import { choices, setupCode } from "../hone/training-choice";

const SHOWN = 3;

/** The first drills of the training, drawn. The catalogue comes with this file, so the calendar
 * loads it only beside an opened skate. */
export default function IceDrills({
  team,
  goalie,
}: {
  team: string;
  goalie: boolean;
}) {
  const { guild } = useWorkspace();
  const { data, isPending } = useQuery(honeQuery(guild, team, false));
  const drills = useMemo(() => {
    if (!data?.practice) return [];
    const { lead, more } = choices(
      data,
      false,
      goalie
        ? "goalie"
        : (data.practice.position ?? trainingPosition(data, false)),
    );
    return [...(lead ? [lead] : []), ...more].slice(0, SHOWN);
  }, [data, goalie]);
  if (!isPending && !drills.length) return null;
  return (
    <ul
      className="calendar-ice-beside__drills"
      aria-busy={isPending || undefined}
    >
      {drills.map(({ i, x }) => (
        <li key={i}>
          <HoneLink className="" team={team} section={i} detail={setupCode(x)}>
            <span className="calendar-ice-beside__ice">
              <DrillPreview x={x} />
            </span>
            <b>{x.title}</b>
            <small>{x.minutes} min</small>
          </HoneLink>
        </li>
      ))}
    </ul>
  );
}
