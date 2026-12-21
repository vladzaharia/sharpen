import { gameSheet, rinkGuideFor } from "../../src/core/rink-guides";
import { Empty } from "../ui";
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
  if (!guide) return <Empty>This rink has no guide.</Empty>;
  return (
    <Guide
      key={`${context.guild}:${context.gameId}:${guide.id}`}
      guide={guide}
      game={{
        title,
        sheet: gameSheet(guide, rink),
        room: context.room,
        report: <RoomReport context={context} />,
      }}
    />
  );
}
