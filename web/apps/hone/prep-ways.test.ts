import { expect, it } from "vitest";
import { type Metric, topics } from "../../../src/team/coaching/topics";
import { endOf, ways } from "./prep-ways";

const keys = Object.keys(topics) as Metric[];
/** As wide as a name stands on a rink of 620 px, in feet. */
const wide = (key: Metric) => (topics[key].name.length * 5.8 + 18) / 3.1;

it("gives every habit a line of its own that ends on the ice", () => {
  expect(new Set(keys.map((key) => ways[key].d)).size).toBe(keys.length);
  for (const key of keys) {
    const [x, y] = endOf(ways[key].d);
    expect(x, key).toBeGreaterThan(0);
    expect(x, key).toBeLessThan(200);
    expect(y, key).toBeGreaterThan(0);
    expect(y, key).toBeLessThan(85);
  }
});

it.each(["scout", "own", "goalie"])(
  "lays no name of a %s habit on another",
  (kind) => {
    const own = keys.filter((key) => topics[key].kind === kind);
    const hits = own.flatMap((a, i) =>
      own.slice(i + 1).flatMap((b) => {
        const [p, q] = [ways[a].at, ways[b].at];
        const apart =
          Math.abs(p[0] - q[0]) >= (wide(a) + wide(b)) / 2 ||
          Math.abs(p[1] - q[1]) >= 8;
        return apart ? [] : [`${topics[a].name} / ${topics[b].name}`];
      }),
    );
    expect(hits).toEqual([]);
    for (const key of own) {
      const [x] = ways[key].at;
      expect(x - wide(key) / 2, key).toBeGreaterThan(0);
      expect(x + wide(key) / 2, key).toBeLessThan(200);
    }
  },
);
