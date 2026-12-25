import { useQuery } from "@tanstack/react-query";
import { Button } from "../../../../packages/ui/src";
import { cyclesLeft, RING_EMPTY } from "../../../../src/copy";
import { type Dashboard, dashboardQuery } from "../../../client";
import { Styles } from "../../../shell/styles";
import { useWorkspace } from "../../../workspace";
import { useStock } from "../ring-panes";
import ringStyles from "../rings-page.css?url";

/**
 * The line under the passes for a ring with less life than this pair takes.
 * The pair can still be recorded; whoever may replace the ring does it here.
 */
export function ShortRing({
  hollow,
  left,
  needed,
}: {
  hollow: string;
  left: number;
  needed: number;
}) {
  const { guild } = useWorkspace();
  const { data } = useQuery(dashboardQuery(guild));
  const ring = data?.hollows.find(({ id }) => id === hollow);
  return (
    <div className="grind-bench__short" data-tour="grind-usage">
      <p role="status">
        {left > 0 ? `${cyclesLeft(left)}, ${needed} needed` : RING_EMPTY}
      </p>
      {data && ring && !data.schedulingOnly && (
        <Replace data={data} ring={ring} />
      )}
    </div>
  );
}

function Replace({
  data,
  ring,
}: {
  data: Dashboard;
  ring: Dashboard["hollows"][number];
}) {
  const { choose, pane } = useStock(data, true);
  return (
    <>
      <Button
        aria-haspopup="dialog"
        onClick={() => choose({ kind: "replace", ring })}
      >
        Replace ring
      </Button>
      <Styles href={ringStyles} />
      {pane}
    </>
  );
}
