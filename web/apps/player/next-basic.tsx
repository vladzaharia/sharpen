import { useQuery } from "@tanstack/react-query";
import { type RefObject, useEffect, useRef, useState } from "react";
import { Block } from "../../../packages/ui/src";
import { useWorkspace } from "../../workspace";
import { type HubData, honeQuery } from "../hone/data";
import { lastJob } from "./jobs";
import type { LeadDrill } from "./next/drill";
import { type LastOf, StrideNext } from "./next/stage";
import { DrillBody, drillLook } from "./next/training";

/** Next of a team without Hone+: the drill that its training opens with waits last. */
export function NextBasic({
  team,
  goalie,
  shared = false,
}: {
  team?: string;
  goalie: boolean;
  /** The page with Hone+ reads this team itself: take its read and do not ask again. */
  shared?: boolean;
}) {
  const { guild } = useWorkspace();
  const read = useQuery({
    ...honeQuery(guild, team ?? "", false),
    enabled: !!team && !shared,
  });
  const held = useRef<number>(undefined);
  const drill = useDrill(read.isError ? undefined : read.data, goalie, held);
  const data = read.data;
  const last: LastOf | undefined =
    team && drill && data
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
  return <StrideNext last={last} />;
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
