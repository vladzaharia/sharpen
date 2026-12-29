import { runInDurableObject } from "cloudflare:test";
import { expect } from "vitest";
import record from "../../video/record-versions.json";
import manifest from "../../video/weights.json";
import { floorOf } from "../src/networks";
import type { TeachOrder } from "../src/orders";
import { sidesOf } from "../src/rules";
import {
  bytesOf,
  call,
  env,
  HOUR,
  lab,
  NOW,
  Program,
  rows,
  saved,
  sha,
  taken,
} from "./machine";

// Games that were read, and the teaching program over them.

export const DAY = 24 * HOUR;
export const TEACH = ["399135", "399881", "400258"];
export const CHOOSE = "398911";
export const EXAM = ["397507", "399331"];
export const LIVE = manifest.numbers.live;
export const NET = "1".repeat(64);
export const OPEN = "2".repeat(64);
export const CANDIDATE = bytesOf("a network that was taught");
export const BARS = {
  "cuts answered +10": true,
  "sure time +2": true,
  "off the roster not higher": true,
  "hidden looks agree": true,
  "the open exam": true,
};

export const SIDES = { a: 11, b: 14 };
export const ALIKE = { a: null, b: null };
/** The film program, with everything a round needs of a game. */
export class Reader extends Program {
  constructor(sides: object = SIDES) {
    super();
    this.files["head.json"] = bytesOf(JSON.stringify({ sides }));
    for (const name of ["crops.jsonl", "numbers.json"])
      this.files[name] = bytesOf(`${name} of a drawn game`);
    for (const name of ["record.tar", "solver.json", "periods.json"])
      this.files[name] = bytesOf(`${name} of a drawn game`);
  }
}
/** The teaching program: it says what the test tells it to. */
export class Teacher extends Program {
  turn?: TeachOrder;
  gifts: string[] = [];
  override files: Record<string, Uint8Array> = {};
  override answer(
    one: Parameters<Program["answer"]>[0],
    body: Uint8Array,
  ): [number, Uint8Array] {
    if (one.path === "/status" && !this.order)
      return [200, bytesOf('{"state":"empty"}')];
    if (one.path.startsWith("/give/")) {
      this.gifts.push(one.path);
      return [204, new Uint8Array()];
    }
    const answer = super.answer(one, body);
    this.turn = this.order as unknown as TeachOrder;
    return answer;
  }
  async says(said: object, files: Record<string, string> = {}) {
    for (const [name, text] of Object.entries(files))
      this.files[name] = bytesOf(text);
    const { status } = this;
    await this.finish();
    this.status = { ...this.status, said };
    return status;
  }
}

export const sql = (query: string, ...values: unknown[]) =>
  runInDurableObject(lab(), (_, state) =>
    state.storage.sql.exec(query, ...values).toArray(),
  );
export const round = async (n = 0) => (await rows("rounds"))[n] ?? {};
export const free = async () => !(await rows("turns")).length;
export const networks = async () =>
  (await env.HONE_WEIGHTS.list()).objects.map(({ key }) => key).sort();

export const films: Record<string, string> = {};
/** A saved game that was read, with the numbers that dressed. */
export async function read(game: string, day: string, sides = SIDES as object) {
  const film = await saved(Number(game), day);
  films[game] = film;
  const team = { skaters: [7, 9], goalies: [1] };
  await sql(
    `INSERT INTO dressed (film_id, numbers) VALUES (?, ?)`,
    film,
    JSON.stringify({ home: team, away: team }),
  );
  // As its reading leaves it (lessons.lab.ts).
  await sql(
    `INSERT INTO readings (film_id, package, tries, cuts, night, began, until, read_at, made, reader) VALUES (?1, 'x', 0, 0, '2036-01-09', ?2, ?2, ?2, ?3, ?4)`,
    film,
    NOW,
    record.made,
    JSON.stringify(floorOf("numbers")),
  );
  const { files } = new Reader(sides);
  await Promise.all(
    Object.entries(files).map(async ([name, bytes]) => {
      const id = crypto.randomUUID();
      await sql(
        `INSERT INTO files (id, film_id, kind, place, bytes, sha256, name, stored_at) VALUES (?, ?, 'kept', 'bucket', ?, ?, ?, ?)`,
        id,
        film,
        bytes.length,
        await sha(bytes),
        name,
        NOW,
      );
      await env.FILMS.put(`${film}/${id}`, bytes);
    }),
  );
}
/** A game that has this side in a part by its number alone. */
export const gameOf = (
  side: string,
  part: "numbers" | "puck" = "numbers",
  nth = 0,
) =>
  [...Array(100).keys()]
    .map((n) => String(410_000 + n))
    .filter((one) => sidesOf(one, "2026-12-08")?.[part] === side)[
    nth
  ] as string;
export const begins = (more: object = {}) =>
  call("nets", {
    part: "numbers",
    net: NET,
    onnx: LIVE,
    taught: [],
    open: OPEN,
    used: [],
    ...more,
  });
/** Nobody has entered the network of the puck in these tests. */
export const NO_PUCK = { what: "failed", part: "puck", bar: null };
export async function ready(sides: Record<string, object> = {}) {
  for (const [n, game] of [...TEACH, CHOOSE, ...EXAM].entries())
    await read(game, `2026-12-0${n + 1}`, sides[game]);
  for (const key of [LIVE, `nets/${NET}`, `sets/numbers/${OPEN}`])
    await env.HONE_WEIGHTS.put(key, "x");
  expect((await begins()).status).toBe(200);
}
/** One turn: the program is given its order, and answers. */
export async function turn(
  said: object | null,
  files: Record<string, string> = {},
): Promise<TeachOrder> {
  const program = new Teacher();
  const courier = await taken(program);
  expect(courier.handed).toMatchObject({ kind: "teach" });
  expect((await courier.begin()).status).toBe(200);
  await courier.until(() => !!program.turn);
  if (said) await program.says(said, files);
  else program.status = { state: "failed", error: "broken" };
  await courier.until(free);
  return program.turn as TeachOrder;
}
/** A second reading, with the candidate. */
export async function second(sides: object = SIDES) {
  const courier = await taken(new Reader(sides));
  expect(courier.handed).not.toHaveProperty("kind");
  await courier.begin();
  await courier.program.finish();
  await courier.until(free);
  return courier.program.order;
}
export const lessons = Object.fromEntries(
  [...TEACH, CHOOSE].map((game) => [`lesson-${game}.tar`, `lesson ${game}`]),
);
export const laid = {
  "numbers-reader.onnx": new TextDecoder().decode(CANDIDATE),
};
export const wants = async (state: string, games: string[]) => ({
  state,
  wants: { games, candidate: await sha(CANDIDATE) },
});
/** A round that passed, as its last turn leaves it. */
export async function passed() {
  const [onnx, net] = [await sha(CANDIDATE), "4".repeat(64)];
  await env.HONE_WEIGHTS.put(onnx, CANDIDATE);
  await env.HONE_WEIGHTS.put(`nets/${net}`, "x");
  await sql(
    `INSERT INTO rounds (name, part, n, state, began, ended, base, base_net, program, judge, package, teach, choose,
       taught_on, onnx, onnx_bytes, onnx_at, net, net_bytes, net_at, exam, exam_night, counted)
     VALUES ('numbers-1', 'numbers', 1, 'passed', ?1, ?1, ?2, ?3, 'program-1', 'j', 'x', ?4, ?5,
       ?4, ?6, ?7, ?1, ?8, 1, ?1, ?9, '2036-01-10', ?10)`,
    NOW,
    LIVE,
    NET,
    JSON.stringify(TEACH),
    JSON.stringify([CHOOSE]),
    onnx,
    CANDIDATE.length,
    net,
    JSON.stringify(EXAM),
    JSON.stringify({ before: {}, after: {}, bars: BARS }),
  );
  await sql(
    `INSERT INTO nets (part, onnx, onnx_bytes, net, net_bytes, taught, at) VALUES ('numbers', ?, ?, ?, 1, ?, ?)`,
    onnx,
    CANDIDATE.length,
    net,
    JSON.stringify(TEACH),
    NOW + 1,
  );
}
