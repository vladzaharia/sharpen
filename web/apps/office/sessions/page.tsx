import { useQuery } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";
import { dashboardQuery } from "../../../client";
import { Sessions as Former } from "../../../operations";
import { useWorkspace } from "../../../workspace";
import { Plan } from "../../sharpening/plan";
import { ListPage } from "./list";

/** Front Office's /sessions: the list, or one of its views. */
export function Sessions(): React.JSX.Element {
  const { guild, operator, scheduler } = useWorkspace();
  const view = useLocation({ select: (location) => location.search.view });
  const { data } = useQuery({ ...dashboardQuery(guild), enabled: false });
  const organizer = scheduler && (!operator || data?.schedulingOnly);
  if (view === "reports") return <Former />;
  return view || organizer ? <Plan quiet /> : <ListPage />;
}
