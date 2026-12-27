/** The least room a plate takes on the board, in hours: a finger's width on a phone. */
const LEAST = 1.5;
/** More than this many at one hour lie behind each other again. */
const MOST = 3;

/** Two things of one evening share their row's height, so that both can be read: which lane each
 * has, and how many lanes there are where it stands. */
export function weekLanes(marks: { from: number; to: number }[]) {
  const lanes = marks.map(() => ({ lane: 0, of: 1 }));
  const order = marks
    .map((mark, at) => ({ at, ...mark }))
    .sort((a, b) => a.from - b.from);
  let group: number[] = [];
  let ends: number[] = [];
  const close = () => {
    for (const at of group) {
      const own = lanes[at];
      if (own) own.of = ends.length;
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
