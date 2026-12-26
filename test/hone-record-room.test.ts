import { describe, expect, it } from "vitest";
import type { GameRecord } from "../src/team/coaching/record/judge";
import { around } from "../web/apps/hone/replay/world/move";
import moments from "./fixtures/record/room-lanes.json";

// The 20 moments `video/tests/test_room.py` reads too. `open` is what `room`
// says; where it does not know (null), `page` is what the picture still draws.
type Player = {
  id: number;
  kind: "skater" | "goalie" | "official" | "other" | "unknown";
  side: "a" | "b" | null;
  at: number[];
  hollow?: number;
};
type Moment = {
  name: string;
  holder: number;
  players: Player[];
  open: Record<string, boolean | null>;
  page?: Record<string, boolean>;
};

describe("open passing lanes", () => {
  it.each(moments as unknown as Moment[])("$name", (moment) => {
    const by = new Map(moment.players.map((one) => [one.id, one]));
    const one = (id: number) => by.get(id) as Player;
    const record = {
      present: () => ({ ids: [...by.keys()], seen: 0 }),
      show: (id: number) => {
        const { at, hollow } = one(id);
        const [x, y] = at as [number, number];
        return { x, y, off: hollow ?? 1, as: hollow ? "hollow" : "seen" };
      },
    } as unknown as GameRecord;
    const { lanes } = around(
      record,
      10,
      moment.holder,
      one(moment.holder).at as [number, number],
      [],
      (id) => ({
        ...one(id),
        kindSure: 100,
        color: null,
        number: null,
        sure: 0,
      }),
      [
        [11, 42.5],
        [189, 42.5],
      ],
    );
    const drawn = Object.fromEntries(lanes.map((l) => [l.to, l.open]));
    for (const [to, open] of Object.entries(moment.open))
      expect(drawn[to]).toBe(open ?? moment.page?.[to]);
  });
});
