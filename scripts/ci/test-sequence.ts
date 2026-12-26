// Deals the test files to the runners of `vitest run --shard`, so that every runner has about the
// same to do. Vitest itself gives each one the same number of files, whatever they hold.
import { BaseSequencer, type TestSpecification } from "vitest/node";
import measured from "./test-seconds.json" with { type: "json" };

// Seconds of the slow files on a CI runner, rounded. A wrong or old number only makes the shares
// less even.
const seconds: Record<string, number> = measured;
/** Any other file, and what each one costs before its first test runs. */
const SHORT = 1.5;
const START = 5;

/** The files of one share: the slowest first, each to the share with the least to do. */
export function share(
  files: readonly string[],
  { index, count }: { index: number; count: number },
) {
  const cost = (file: string) => (seconds[file] ?? SHORT) + START;
  const loads = Array.from({ length: count }, () => 0);
  const mine: string[] = [];
  for (const file of [...files].sort(
    (a, b) => cost(b) - cost(a) || (a < b ? -1 : 1),
  )) {
    const to = loads.indexOf(Math.min(...loads));
    loads[to] = (loads[to] ?? 0) + cost(file);
    if (to === index - 1) mine.push(file);
  }
  return mine;
}

export class EvenShares extends BaseSequencer {
  override async shard(specs: TestSpecification[]) {
    const { root, shard } = this.ctx.config;
    if (!shard) return specs;
    const path = (spec: TestSpecification) =>
      spec.moduleId.slice(root.length + 1);
    const mine = new Set(share(specs.map(path), shard));
    return specs.filter((spec) => mine.has(path(spec)));
  }
}
