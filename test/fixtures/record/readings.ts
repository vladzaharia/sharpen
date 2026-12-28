// Two readings of one film, shared by the tests of what is carried from one to the other and of the switch between them.
import { expect } from "vitest";
import {
  openReading,
  type Reading,
} from "../../../src/team/coaching/record/again-carry";
import type { NumberRow } from "../../../src/team/coaching/record/carry";
import {
  checkParts,
  type Head,
  MINUTE,
  type PathMinute,
  type PathRow,
  type Shift,
  type Side,
} from "../../../src/team/coaching/record/form";
import {
  type Fix,
  putFix,
  putTap,
  type Tap,
  writeNumbers,
} from "../../../src/team/coaching/record/numbers";
import { userId } from "../../helpers";
import { seedTeam } from "../../smartmatch-golden";
import madeUp from "./made-up.json";

// Seventy seconds. Side a wears 1, ours, and side b wears 6.
export const head = madeUp.head as unknown as Head;
export const end = 699;
export const film = "game-first";

export type Walk = (m: number) => [x: number, y: number];
export type Path = {
  id: number;
  way: Walk;
  side?: Side;
  first?: number;
  last?: number;
  how?: string;
};
/** Everybody skates along the rink, each in a lane, ten feet from the next. */
export const lane =
  (y: number): Walk =>
  (m) => [20 + m / 10, y];
export const [ann, bea, cat] = [lane(20), lane(30), lane(40)];

type Cut = [path: number, first: number, last: number][][];
/** The files of these paths. Each is a shift of its own unless `shifts` joins or cuts them. */
export function drawn(paths: Path[], shifts?: Cut) {
  const rows = paths.map(
    ({ id, side = "a", first = 0, last = end }): PathRow => [
      ...([id, "skater", 95, side, 95, first, last] as const),
    ],
  );
  const places: Record<number, PathMinute[]> = { 0: [], 1: [] };
  for (const { id, way, first = 0, last = end, how = "s" } of paths)
    for (const n of [0, 1]) {
      const from = Math.max(first, n * MINUTE);
      const to = Math.min(last, (n + 1) * MINUTE - 1);
      if (to < from) continue;
      const at = Array.from({ length: to - from + 1 }, (_, i) =>
        way(from + i).map((v) => Math.round(v * 10)),
      );
      const steps = (k: number) =>
        at.map((p, i) => (p[k] as number) - (at[i - 1]?.[k] ?? 0));
      places[n]?.push({
        ...{ id, from: from - n * MINUTE, x: steps(0), y: steps(1) },
        ...{ how: how.repeat(at.length), off: at.map(() => 15) },
      });
    }
  const cut =
    shifts ?? rows.map((r) => [[r[0], r[5], r[6]] as [number, number, number]]);
  const all = cut.map((parts, i): Shift => {
    const [on, off] = [parts[0]?.[1] ?? 0, parts.at(-1)?.[2] ?? 0];
    const fill = parts.slice(1).flatMap(([, first], k) => {
      const from = (parts[k]?.[2] ?? 0) + 1;
      const still = Array.from({ length: first - from }, (_, j) => +!j * 500);
      return still.length ? [{ from, x: still, y: still }] : [];
    });
    return {
      ...{ id: i + 1, kind: "skater", on, off, parts, fill },
      sure: [[95, off - on + 1]],
      side: rows.find((r) => r[0] === parts[0]?.[0])?.[3] ?? null,
    };
  });
  return { places, paths: { 0: rows }, shifts: { 0: all } };
}
/** A record of them. */
export function made(
  paths: Path[],
  shifts?: Cut,
  over: Partial<Head> = {},
): Reading {
  const parts = drawn(paths, shifts);
  const its = { ...head, ...over };
  checkParts(parts, its);
  return openReading(its, parts);
}

/** A number read on a path. */
export const reads = (
  path: number,
  number: number,
  [first, last]: [number, number] = [100, 400],
  color = 1,
): NumberRow => [path, number, color, 20, 94, first, last];
/** Ann's 9 was wrong: she is 22. Looked at at 20.0. */
export const fix = (over: Partial<Fix> = {}): Fix => ({
  ...{ path: 1, first: 100, moment: 200, number: 22, by: "captain", at: 5 },
  ...over,
});
export const tap = (over: Partial<Tap> = {}): Tap => ({
  ...{ person_id: "t-a", path: 1, first: 0, answer: "me", at: 7 },
  ...over,
});

export const three = (ids: [number, number, number] = [1, 2, 3]): Path[] => [
  { id: ids[0], way: ann },
  { id: ids[1], way: bea },
  { id: ids[2], way: cat, side: "b" },
];

export const now = Date.UTC(2030, 0, 15, 20) / 1000;
const start = now - 2 * 86400;

/** A reviewed game with the old reading, a correction and an answer. */
export function seed(sql: SqlStorage) {
  seedTeam(sql, "t");
  sql.exec(
    "INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES ('t',1,1,1)",
  );
  sql.exec(
    `INSERT INTO games(id,team_id,kind,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at)
      VALUES ('first','t','game',?1,?1+3600,'America/Los_Angeles','2030-01-13','12:00','Wolves','manual','final',0,0)`,
    start,
  );
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,
      home_ref,away_ref,home_name,away_name,our_side,request,quote,active,coverage)
      VALUES ('first','t','first','first','own','game',?1,'complete',?2,?2,?2,?2+3600,'t',json_array('name','wolves'),
        'Ours','Wolves','home','{}','{}',1,'{"complete":false,"replay":{"parts":1,"mapped":true}}')`,
    ...[userId, start],
  );
  for (const [person, number] of [
    ["t-a", 9],
    ["t-b", 17],
  ])
    sql.exec(
      "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES ('first',?,?,0)",
      ...[number, person],
    );
  expect(writeNumbers(sql, "t", film, [reads(1, 9), reads(2, 17)], made(three()))).toBe(true);
  putFix(sql, "t", film, fix());
  putTap(sql, "t", film, tap());
}
