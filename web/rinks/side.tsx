import { useState } from "react";
import { Action, Button, Empty } from "../../packages/ui/src";
import {
  gameSheet,
  guideId,
  rinkGuide,
  rinkGuideFor,
} from "../../src/core/rink-guides";
import { useSide } from "../shell/area";
import { Task } from "../shell/side";
import { Pending } from "../ui";
import { usePageDetail } from "../use-page-search";
import { readRinkSide, rinkSide } from "./address";
import { useRinkBrowser } from "./browse";
import { Guide, type GuideGame } from "./guide";
import { publicSheet } from "./navigation";
import { RinkSign } from "./plan/signs";
import type { Reader } from "./reader";
import { displayRoom, type RoomContext, RoomForm } from "./report";

/** What a game adds to its guide when its page knows it. */
export type GameLook = Pick<
  GuideGame,
  "paint" | "crest" | "time" | "number"
> & {
  /** "Tonight". */
  day?: string;
};

/** The game whose page the guide was opened from. */
export type Match = {
  rink: string;
  title: string;
  context: RoomContext;
  look?: GameLook;
};

/** The guide of one rink beside the page a person is on. */
export function RinkSide({
  rest,
  waiting = false,
  reader,
  match,
  onClose,
  onLarge,
}: {
  /** The rink, its sheet and the open section, as the address has them. */
  rest: string;
  waiting?: boolean;
  reader?: Reader;
  match?: Match;
  onClose: () => void;
  /** The same guide in the main area. */
  onLarge: (
    id: string,
    at: { pad?: string; section?: string; topic?: string; place?: string },
  ) => void;
}) {
  const { rink, pad, ...open } = readRinkSide(rest);
  const placed = open.section === "place" ? open.topic : undefined;
  const { section, topic } = placed ? {} : open;
  const side = useSide();
  const { open: step, back } = usePageDetail("side");
  // The place a sheet was opened over. Closing the sheet leaves it chosen.
  const [under, setUnder] = useState<string>();
  const over = section === "hockey" || section === "services";
  const place = placed ?? (over ? under : undefined);
  const browser = useRinkBrowser();
  const [sharing, setSharing] = useState(false);
  const id = guideId(rink);
  const guide = id && rinkGuide(id);
  if (!id || !guide)
    return (
      <Task title="Rink guide" paint="accent" onClose={onClose}>
        <Empty
          action={<Button onClick={() => browser.show()}>All rinks</Button>}
        >
          No guide for this rink
        </Empty>
      </Task>
    );
  const here = match && rinkGuideFor(match.rink)?.id === id ? match : undefined;
  const sheet =
    publicSheet(guide, pad ?? null) ??
    (here ? gameSheet(guide, here.rink) : undefined);
  const [ice] =
    (sheet ? guide.sheets[sheet - 1] : undefined)?.split(" · ") ?? [];
  const room = here?.context.room;
  const { day, ...look } = here?.look ?? {};
  return (
    <Task
      title={guide.name}
      paint="accent"
      className="rinks-guide__pane"
      onClose={onClose}
    >
      {waiting ? (
        <Pending />
      ) : (
        <Guide
          key={`${id} ${sheet}`}
          side
          guide={guide}
          initialSheet={sheet}
          browse={browser.show}
          onLarge={() => onLarge(id, { pad, section, topic, place })}
          own={reader?.own(id)}
          navigation={{
            section,
            topic,
            place,
            show: (next, about) => {
              setUnder(place);
              const to = rinkSide(id, sheet, next, about);
              // What opens over the guide is a step; the way here is another look at it.
              if (next === "hockey" || next === "services") side.open(to);
              else side.replace(to);
            },
            close: () => back(rinkSide(id, sheet, place && "place", place)),
            choose: (next) => {
              if (!next) {
                if (placed) back(rinkSide(id, pad));
                return;
              }
              const to = rinkSide(id, pad, "place", next);
              // From place to place is one step, so Back closes it at once.
              if (placed) side.replace(to, (entry) => entry);
              else step(to);
            },
          }}
          game={
            here
              ? {
                  ...look,
                  title: here.title,
                  when: [day, ice ?? guide.name].filter(Boolean).join(", "),
                  sheet,
                  room: displayRoom(here.context),
                  share: room?.canReport && (
                    <Action
                      sign={<RinkSign name="share" />}
                      onClick={() => setSharing(true)}
                    >
                      {room.label ? "Update room" : "Share room"}
                    </Action>
                  ),
                }
              : reader?.gameAt(id, sheet)
          }
        />
      )}
      {sharing && here && room && (
        <RoomForm
          key={here.context.gameId}
          context={here.context}
          room={room}
          close={() => setSharing(false)}
        />
      )}
    </Task>
  );
}
