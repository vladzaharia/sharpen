import { describe, expect, it } from "vitest";
import { around } from "../web/apps/hone/replay/world/move";
import type { Skater } from "../web/apps/hone/replay/world/seen";
import moments from "./fixtures/record/room-lanes.json";

// 20 moments. `open` is what the record can say; where it does not know (null),
// `page` is what the picture still draws.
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
  page?: Record<string, boolean | null>;
};

describe("open passing lanes", () => {
  it.each(moments as unknown as Moment[])("$name", (moment) => {
    const players = moment.players.map(
      ({ id, at, hollow, kind, side }): Skater => ({
        id,
        x: at[0] as number,
        y: at[1] as number,
        off: hollow ?? 1,
        known: hollow ? "hollow" : "seen",
        chosen: id === moment.holder,
        moved: false,
        look: { kind, side, kindSure: 100, color: null, number: null, sure: 0 },
      }),
    );
    const holder = players.find((one) => one.chosen);
    if (!holder) throw new Error("Missing passer");
    const { lanes } = around(players, holder, [
      [11, 42.5],
      [189, 42.5],
    ]);
    const drawn = Object.fromEntries(lanes.map((l) => [l.to, l.open]));
    for (const [to, open] of Object.entries(moment.open))
      expect(drawn[to]).toBe(open ?? moment.page?.[to]);
  });
});
