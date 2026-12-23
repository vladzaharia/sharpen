import { useQuery } from "@tanstack/react-query";
import { type RefObject, useEffect, useRef, useState } from "react";
import { Block } from "../../../packages/ui/src";
import { useWorkspace } from "../../workspace";
import { type HubData, honeQuery } from "../hone/data";
import { lastJob } from "./jobs";
import type { LeadDrill } from "./next/drill";
import type { LastOf } from "./next/stage";
import { DrillBody, drillLook } from "./next/training";

/** What waits last in Next without film: the drill that the team's training opens with. */
export function useDrillLast(
  team: string | undefined,
  goalie: boolean,
  /** The film of Hone+ reads this team itself: take its read and do not ask again. */
  shared: boolean,
): LastOf | undefined {
  const { guild } = useWorkspace();
  const read = useQuery({
    ...honeQuery(guild, team ?? "", false),
    enabled: !!team && !shared,
  });
  const held = useRef<number>(undefined);
  const drill = useDrill(read.isError ? undefined : read.data, goalie, held);
  const data = read.data;
  return team && drill && data
    ? {
        job: lastJob("drill", team),
        draw: (job, turn) => (
          <Block key={job.id} id={job.id} {...drillLook(drill)}>
            <DrillBody
              drill={drill}
              team={team}
              data={data}
              hold={() => {
                held.current = drill.i;
              }}
              turn={turn}
            />
          </Block>
        ),
      }
    : undefined;
}

/** Nobody waits for it: without the catalogue there is one job less. */
function useDrill(
  data: HubData | undefined,
  goalie: boolean,
  held: RefObject<number | undefined>,
) {
  const [drill, setDrill] = useState<LeadDrill | null>(null);
  useEffect(() => {
    let gone = false;
    if (!data) return;
    void import("./next/drill")
      .then(
        ({ leadDrill }) =>
          !gone &&
          setDrill((old) =>
            // Saved drills lead the choice: marking this one must not swap it away.
            old && old.i === held.current
              ? old
              : leadDrill(data, goalie) || null,
          ),
      )
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [data, goalie, held]);
  return drill;
}
