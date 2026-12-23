import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Block } from "../../../packages/ui/src";
import { useWorkspace } from "../../workspace";
import { type HubData, honeQuery } from "../hone/data";
import { lastJob } from "./jobs";
import type { LeadDrill } from "./next/drill";
import type { Training } from "./next/opening";
import { DrillBody, drillLook } from "./next/training";

/** What waits last in Next without film: the drill that the team's training opens with. */
export function useDrillLast(
  team: string | undefined,
  goalie: boolean,
  /** The film of Hone+ reads this team itself: take its read and do not ask again. */
  shared: boolean,
): Training {
  const { guild } = useWorkspace();
  const read = useQuery({
    ...honeQuery(guild, team ?? "", false),
    enabled: !!team && !shared,
  });
  const data = read.data;
  const drill = useDrill(team, read.isError ? undefined : data, goalie);
  if (!team || read.isError) return null;
  // Without a signal the read stands still: nothing, at once.
  if (!data) return read.fetchStatus === "paused" ? null : undefined;
  if (!drill) return drill;
  return {
    job: lastJob("drill", team),
    draw: (job, turn) => (
      <Block key={job.id} id={job.id} {...drillLook(drill)}>
        <DrillBody drill={drill} team={team} data={data} turn={turn} />
      </Block>
    ),
  };
}

type Chosen = { team: string; goalie: boolean; drill: LeadDrill | null };

/** The team's drill, `null` for none, `undefined` while the catalogue is on its way. */
function useDrill(
  team: string | undefined,
  data: HubData | undefined,
  goalie: boolean,
) {
  const [chosen, setChosen] = useState<Chosen>();
  // The catalogue is asked beside the team's training, not after it.
  useEffect(() => {
    if (team) void import("./next/drill").catch(() => undefined);
  }, [team]);
  useEffect(() => {
    let gone = false;
    if (!team || !data) return;
    void import("./next/drill")
      .then(
        ({ leadDrill }) =>
          !gone &&
          setChosen((old) =>
            // The first one stays for the visit, whatever is read again.
            old?.team === team && old.goalie === goalie && old.drill
              ? old
              : { team, goalie, drill: leadDrill(data, goalie) || null },
          ),
      )
      .catch(() => !gone && setChosen({ team, goalie, drill: null }));
    return () => {
      gone = true;
    };
  }, [team, data, goalie]);
  return chosen?.team === team && chosen?.goalie === goalie
    ? chosen?.drill
    : undefined;
}
