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
      const net = Number(
        /translate\(([\d.-]+) 300\)"><g fill="none"/.exec(svg)?.[1],
      );
      expect(net).toBeGreaterThanOrEqual(0);
      expect(net + 140).toBeLessThan(STUB_X);
    }
});
