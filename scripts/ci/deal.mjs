// Splits a long browser check over several runners: `--shard=2/5` runs the second of five hands.
import { readFileSync } from "node:fs";

// Seconds of the slow scenarios on a CI runner, rounded. Any other counts as 30. A wrong or old
// number only makes the hands less even.
const seconds = JSON.parse(
  readFileSync(new URL("./seconds.json", import.meta.url), "utf8"),
);

/** Takes `--shard=<hand>/<hands>` out of the arguments, so that the other ones keep their places. */
export function takeShard(argv = process.argv) {
  const at = argv.findIndex((arg) => arg.startsWith("--shard="));
  if (at < 0) return [1, 1];
  const [given] = argv.splice(at, 1);
  const [hand, hands] = given.slice("--shard=".length).split("/").map(Number);
  if (
    !(Number.isInteger(hands) && Number.isInteger(hand)) ||
    hand < 1 ||
    hand > hands
  )
    throw new Error(`--shard must look like 2/5, got "${given}".`);
  return [hand, hands];
}

/** The same for parts that are only known as they come: says of each whether it is this hand's. */
export function dealer([hand, hands], other) {
  const loads = Array.from({ length: hands }, () => 0);
  return (name) => {
    const to = loads.indexOf(Math.min(...loads));
    loads[to] += seconds[name] ?? other;
    return to === hand - 1;
  };
}

/** The names of one hand: the slowest first, each to the hand with the least to do. */
export function deal(
  names,
  [hand, hands],
  cost = (name) => seconds[name] ?? 30,
) {
  const loads = Array.from({ length: hands }, () => 0);
  const mine = [];
  for (const name of [...names].sort((a, b) => cost(b) - cost(a))) {
    const to = loads.indexOf(Math.min(...loads));
    loads[to] += cost(name);
    if (to === hand - 1) mine.push(name);
  }
  return mine.sort();
}
