import { useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { Action } from "../../packages/ui/src";
import { gameSheet, rinkGuideFor } from "../../src/core/rink-guides";
import { usePageChange, usePageDetail } from "../use-page-search";
import { useRinkBrowser } from "./browse";
import { Guide, type GuideGame } from "./guide";
import { NoGuide } from "./missing";
import { RinkSign } from "./plan/signs";
import { displayRoom, type RoomContext, RoomForm } from "./report";

/** What a game adds to its guide when its page knows it. */
export type GameLook = Pick<
  GuideGame,
  "paint" | "crest" | "time" | "number"
> & {
  /** "Tonight". */
  day?: string;
};

export default function GameGuide({
  rink,
  context,
  title,
  look: { day, ...look } = {},
}: {
  rink: string;
  context: RoomContext;
  title: string;
  look?: GameLook;
}) {
  const guide = rinkGuideFor(rink);
  const { section, topic } = useSearch({ strict: false });
  const change = usePageChange();
  const detail = usePageDetail("section", ["topic"]);
  const browser = useRinkBrowser();
  const [sharing, setSharing] = useState(false);
  if (!guide) return <NoGuide rink={rink} onAll={browser.show} />;
  const sheet = gameSheet(guide, rink);
  const [ice] =
    (sheet ? guide.sheets[sheet - 1] : undefined)?.split(" · ") ?? [];
  const { room } = context;
  return (
    <>
      <Guide
        key={`${context.guild}:${context.gameId}:${guide.id}`}
        guide={guide}
        browse={browser.show}
        navigation={{
          section,
          topic,
          show: (next, topic) => {
            if (next === "hockey" || next === "services")
              detail.open(next, { topic });
            else change({ section: next === "map" ? undefined : next, topic });
          },
          close: detail.close,
        }}
        game={{
          ...look,
          title,
          when: [day, ice ?? guide.name].filter(Boolean).join(", "),
          sheet,
          room: displayRoom(context),
          share: room?.canReport && (
            <Action
              sign={<RinkSign name="share" />}
              onClick={() => setSharing(true)}
            >
              {room.label ? "Update room" : "Share room"}
            </Action>
          ),
        }}
      />
      {sharing && room && (
        <RoomForm
          key={context.gameId}
          context={context}
          room={room}
          close={() => setSharing(false)}
        />
      )}
    </>
  );
}
