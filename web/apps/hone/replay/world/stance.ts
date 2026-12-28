// Drawing worker. A body is only a list of offsets. Reopen the matching
// authorized places here, and never pass a body to the judge or back to film.
import {
  type BodyFile,
  bodyFits,
  bodyMoments,
  stepsAFoot,
} from "../../../../../src/team/coaching/record/body";
import {
  type PathRow,
  RATE,
  type SentHead,
  unpackPart,
} from "../../../../../src/team/coaching/record/form";
import { openRecord } from "../../../../../src/team/coaching/record/judge";

export type DrawingRequest = {
  packed: ArrayBuffer;
  minute: number;
  head: SentHead;
  paths: PathRow[];
  places: unknown;
  cuts: [path: number, moment: number][];
};

// Each run has one identity and no missing places. The stick can disappear
// independently. Keep one array per sample so fitting can copy a short window.
function run(id: number, goalie: boolean, from: number, piece: number) {
  return {
    id,
    goalie,
    from,
    piece,
    xyz: [] as number[][],
    marks: [] as string[],
    sure: [] as number[][],
    skates: [] as number[][],
    skatesSure: [] as number[][],
    head: [] as number[][],
    headSure: [] as number[],
    anglesHow: [] as string[],
    stick: [] as (number[] | null)[],
    stickMarks: [] as (string | null)[],
    stickSure: [] as (number[] | null)[],
  };
}

export type Drawing = ReturnType<typeof run>;

// First sample is absolute, then steps. A missing sample adds zero.
function accumulate(fields: number[][]) {
  const sums = new Int32Array(fields.length);
  return (i: number) =>
    fields.map((steps, n) => {
      const v = (sums[n] ?? 0) + (steps[i] ?? 0);
      sums[n] = v;
      return v;
    });
}

async function drawings({
  packed,
  minute,
  head,
  places,
  paths,
  cuts,
}: DrawingRequest) {
  const file = (await unpackPart("body", packed, head)) as BodyFile;
  const parts = { places: { [minute]: places }, paths: { 0: paths } };
  const game = openRecord(head, parts);
  if (!bodyFits({ [minute]: file }, parts))
    throw new Error("Unmatched drawing");
  const roles = new Map(paths.map(([id, kind]) => [id, kind]));
  const starts = new Map<number, number[]>();
  for (const [id, at] of cuts) {
    const edges = starts.get(id) ?? [];
    edges.push(at);
    starts.set(id, edges);
  }
  const out: Drawing[] = [];
  for (const row of file.rows) {
    const role = roles.get(row.id);
    if (!role || role === "other") continue;
    const body = accumulate(row.body);
    const skates = accumulate(row.skates);
    const gaze = accumulate(row.head);
    const stick = row.stick && accumulate(row.stick);
    const size = row.how[0]?.length ?? 0;
    const changes = starts.get(row.id)?.sort((a, b) => a - b) ?? [];
    let piece = 0;
    let current: Drawing | undefined;
    for (let i = 0; i < size; i++) {
      const moment = minute * bodyMoments + row.from + i;
      const at = (2 * moment) / RATE;
      const place = game.show(row.id, at);
      if (!place || row.how[0]?.[i] === "-" || at > head.seconds) {
        current = undefined;
        continue;
      }
      while ((changes.at(piece) ?? Infinity) <= 2 * moment) piece++;
      if (!current || current.piece !== piece) {
        current = run(row.id, role === "goalie", moment, piece);
        out.push(current);
      }
      const absolute = (values: number[]) =>
        values.map(
          (value, n) =>
            value / stepsAFoot +
            (n % 3 === 0 ? place.x : n % 3 === 1 ? place.y : 0),
        );
      const signs = row.how.map((one) => one[i]).join("");
      // A digit represents a ten-point band. Use its midpoint.
      const scores = row.sure.map((one) => (Number(one[i]) + 0.5) / 10);
      current.xyz.push(absolute(body(i)));
      current.marks.push(signs.slice(0, 14));
      current.sure.push(scores.slice(0, 14));
      current.skates.push(skates(i));
      current.skatesSure.push(scores.slice(14, 16));
      current.head.push(gaze(i));
      current.headSure.push(scores[16] ?? 0);
      current.anglesHow.push(signs.slice(14, 17));
      const held = stick && signs[17] !== "-" ? absolute(stick(i)) : null;
      current.stick.push(held);
      current.stickMarks.push(held ? signs.slice(17) : null);
      current.stickSure.push(held ? scores.slice(17) : null);
    }
  }
  return out;
}

self.onmessage = async ({ data }: MessageEvent<DrawingRequest>) => {
  try {
    self.postMessage(await drawings(data));
  } catch {
    self.postMessage(null);
  }
};
