import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { type Dashboard, dashboardQuery } from "../../client";
import { type SideProps, useSide } from "../../shell/area";
import { useWorkspace } from "../../workspace";
import { useStock } from "./ring-panes";
import { useGrind } from "./rings-page";
import type { Ring } from "./stock";

/** A ring beside the hollows, by its hollow: the page's own read says the rest. */
export function RingSide({ rest, onClose }: SideProps) {
  const { guild } = useWorkspace();
  const { data } = useQuery(dashboardQuery(guild));
  const { replace } = useSide();
  const ring = data?.hollows.find((item) => item.id === rest);
  const unknown = Boolean(data) && !ring;
  useEffect(() => {
    if (unknown) replace(undefined);
  }, [unknown, replace]);
  if (!data || !ring) return null;
  return <Opened key={ring.id} data={data} ring={ring} close={onClose} />;
}

function Opened({
  data,
  ...aside
}: {
  data: Dashboard;
  ring: Ring;
  close: () => void;
}) {
  return useStock(data, useGrind(), aside).pane;
}
