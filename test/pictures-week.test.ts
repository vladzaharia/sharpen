import { expect, it } from "vitest";
import { STUB_X } from "../src/pictures/draw";
import { week } from "../src/pictures/faces/week";

const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(
  (day, i) => ({
    day,
    date: String(14 + i),
    times: [{ at: "4:00", pm: true }],
  }),
);

it("keeps the empty net on the ticket, beside those who go, on every day", () => {
  for (const on of days.keys())
    for (const numbers of [["19"], ["19", "9"], ["19", "9", "17"]]) {
      const svg = week(
        {
          us: { name: "Ice Owls", short: "IO", primary: "#14532d" },
          kind: "drop-in",
          rink: "Iceplex",
          days,
          meet: [{ on, time: 0, numbers, hole: true }],
          next: { day: "Sat", date: "19" },
        },
        "Drop-in",
      );
      // The rim in the body and the cut in the mask, at one place and 92 high.
      const [rim, cut, ...rest] = [
        ...svg.matchAll(/translate\(([\d.-]+) 304\) scale\(0\.8846\)/g),
      ].map((found) => Number(found[1]));
      expect(rest).toEqual([]);
      expect(cut).toBe(rim);
      expect(rim).toBeGreaterThanOrEqual(0);
      expect((rim as number) + (140 * 92) / 104).toBeLessThan(STUB_X);
    }
});
