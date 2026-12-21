import { useSearch } from "@tanstack/react-router";
import { gameSheet, rinkGuideFor } from "../../src/core/rink-guides";
import { Empty } from "../ui";
import { usePageChange } from "../use-page-search";
import { Guide } from "./guide";
import { type RoomContext, RoomReport } from "./report";

export default function GameGuide({
  rink,
  context,
  title,
}: {
  rink: string;
  context: RoomContext;
  title: string;
}) {
  const guide = rinkGuideFor(rink);
  const { section, topic } = useSearch({ strict: false });
  const change = usePageChange();
  if (!guide) return <Empty>This rink has no guide.</Empty>;
  return (
    <Guide
      key={`${context.guild}:${context.gameId}:${guide.id}`}
      guide={guide}
      navigation={{
        section,
        topic,
        show: (next, topic) =>
          change({ section: next === "map" ? undefined : next, topic }),
      }}
      game={{
        title,
        sheet: gameSheet(guide, rink),
        room:
          context.room ??
          (context.scheduleRoom !== undefined
            ? { label: context.scheduleRoom }
            : undefined),
        report: context.room && <RoomReport context={context} />,
      }}
    />
  );
}
