import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Button } from "../../../../packages/ui/src";
import { type Dashboard, dashboardQuery } from "../../../client";
import { grindPaths } from "../../../routes";
import { Styles } from "../../../shell/styles";
import { scopedSearch, useWorkspace } from "../../../workspace";
import { useStock } from "../ring-panes";
import ringStyles from "../rings-page.css?url";
import { Fault } from "./state";

const SAID = "Not enough cycles left";

/** Whether a refused record was refused for the ring's life. */
export const shortRing = (error: Error | null) =>
  !!error && /enough cycles/i.test(error.message);

/**
 * The strip for a ring that cannot take the pair. Whoever may replace a ring
 * does it here; whoever may not is sent to the hollows.
 */
export function ShortRing({ hollow }: { hollow: string }) {
  const { guild } = useWorkspace();
  const navigate = useNavigate();
  const { data } = useQuery(dashboardQuery(guild));
  const ring = data?.hollows.find(({ id }) => id === hollow);
  if (data && ring && !data.schedulingOnly)
    return <Replaceable data={data} ring={ring} />;
  return (
    <Fault
      said={SAID}
      fix={
        <Button
          onClick={() =>
            void navigate({
              to: grindPaths.hollows,
              search: scopedSearch({}, guild),
            })
          }
        >
          Hollows
        </Button>
      }
    />
  );
}

function Replaceable({
  data,
  ring,
}: {
  data: Dashboard;
  ring: Dashboard["hollows"][number];
}) {
  const { choose, pane } = useStock(data, true);
  return (
    <>
      <Fault
        said={SAID}
        fix={
          <Button
            aria-haspopup="dialog"
            onClick={() => choose({ kind: "replace", ring })}
          >
            Replace ring
          </Button>
        }
      />
      <Styles href={ringStyles} />
      {pane}
    </>
  );
}
