/** The least room a plate takes on the board, in hours: a finger's width on a phone. */
const LEAST = 1.5;
/** More than this many at one hour lie over each other. */
const MOST = 3;

/** Two things of one evening stand side by side in one block: which place each has in it, how many
 * places the block has, and the hour it starts. */
export function weekLanes(marks: { from: number; to: number }[]) {
  const lanes = marks.map(({ from }) => ({ lane: 0, of: 1, start: from }));
  const order = marks
    .map((mark, at) => ({ at, ...mark }))
    .sort((a, b) => a.from - b.from);
  let group: number[] = [];
  let ends: number[] = [];
  const close = () => {
    for (const at of group) {
      const own = lanes[at];
      if (own) {
        own.of = ends.length;
        own.start = marks[group[0] ?? at]?.from ?? own.start;
      }
    }
    group = [];
    ends = [];
  };
  for (const { at, from, to } of order) {
    if (ends.length && ends.every((end) => end <= from)) close();
    let lane = ends.findIndex((end) => end <= from);
    if (lane < 0)
      lane = ends.length < MOST ? ends.length : ends.indexOf(Math.min(...ends));
    ends[lane] = Math.max(to, from + LEAST);
    group.push(at);
    const own = lanes[at];
    if (own) own.lane = lane;
  }
  close();
  return lanes;
}
