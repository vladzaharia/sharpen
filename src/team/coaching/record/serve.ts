import { changed, missing, privateHeaders } from "../../../replay-route";
import type { BodyFile } from "./body";
import { partFile, recordHead, recordPart } from "./feet";
import {
  type Head,
  isSent,
  MINUTE,
  type MoveMinute,
  PARTS,
  type PathRow,
  type Play,
  type PuckMinute,
  RATE,
  type Shift,
  sentHead,
  unpackPart,
} from "./form";
import {
  type BodyGrant,
  carriedRows,
  figuresOf,
  type Named,
  ourRows,
  type Readers,
  type RecordGrant,
} from "./grant";
import { type GameRecord, openRecord } from "./judge";
import { sameMaking } from "./making";

const words = ["id", "team", "guild", "record", "minute", "more", "make"];
/** One sweater: with `record=mate` alone. */
const sweaterWords = ["side", "number"];
/** Speeds are smoothed over 0.6 seconds: this near to another number they are partly somebody else's. */
const edge = 7;
const told = (value: unknown) =>
  Response.json(value, { headers: privateHeaders });
const file = (data: BodyInit) =>
  new Response(data, {
    headers: { ...privateHeaders, "Content-Type": "application/octet-stream" },
  });
const packed = async (value: unknown) =>
  file(
    await new Response(
      new Blob([JSON.stringify(value)])
        .stream()
        .pipeThrough(new CompressionStream("gzip")),
    ).arrayBuffer(),
  );

type Worn = { shifts: Shift[]; readers: Readers };
/** The numbers on the shifts of a record. Nothing: nobody's figures can be told. */
async function worn(
  bucket: R2Bucket,
  grant: RecordGrant,
  head: Head,
  record: GameRecord,
): Promise<Worn | undefined> {
  const [shifts, paths] = await Promise.all([
    recordPart(bucket, grant.prefix, head, "shifts"),
    recordPart(bucket, grant.prefix, head, "paths"),
  ]);
  if (!shifts || !paths) return;
  try {
    const some = shifts as Shift[];
    const ends = paths as PathRow[];
    return {
      shifts: some,
      readers: figuresOf(grant, record, some, head.sides, ends),
    };
  } catch {
    return;
  }
}

/**
 * One minute's numbers of our own, carried. Where the shifts cannot carry them, only where they were read.
 */
async function numbersIn(
  bucket: R2Bucket,
  grant: RecordGrant,
  head: Head,
  paths: PathRow[],
  n: number,
): Promise<number[][]> {
  const [first, last] = [n * MINUTE, (n + 1) * MINUTE - 1];
  const shifts = await recordPart(bucket, grant.prefix, head, "shifts");
  if (shifts)
    try {
      const record = openRecord(head, {});
      return carriedRows(
        ...[grant, record, shifts as Shift[], head.sides, paths],
        ...[first, last],
      );
    } catch {
      // Rows that do not fit the shifts are still told as they were read.
    }
  return ourRows(grant, head.sides, paths).flatMap(
    ([path, number, color, , sure, from, to]) =>
      number !== null && color !== null && from <= last && first <= to
        ? [
            [
              ...[path, number, color],
              ...[Math.max(from, first), Math.min(to, last), sure],
            ],
          ]
        : [],
  );
}

/**
 * A name for each number of ours, as `[side, number, name]`. A number two wear at once is nobody's name. Nothing to go
 * by: none.
 */
function namesFor(all: Worn | undefined, named: Named[], sides: Head["sides"]) {
  if (!all) return [];
  const two = new Set(
    all.readers.twice.map(([color, number]) => `${number}/${color}`),
  );
  const sorted = named.toSorted((a, b) => a.number - b.number);
  return (["a", "b"] as const).flatMap((side) =>
    sorted.flatMap(({ number, color, name }) =>
      sides[side] === color && !two.has(`${number}/${color}`)
        ? [[side, number, name] as const]
        : [],
    ),
  );
}

/** Speeds only at moments whose figures the viewer may see. Nothing: it cannot be read. */
async function movement(
  bucket: R2Bucket,
  grant: RecordGrant,
  head: Head,
  n: number,
): Promise<MoveMinute[] | undefined> {
  const [places, rows, paths] = await Promise.all([
    recordPart(bucket, grant.prefix, head, "places", n),
    recordPart(bucket, grant.prefix, head, "movement", n),
    recordPart(bucket, grant.prefix, head, "paths"),
  ]);
  if (!places || !rows || !paths) return;
  const all = await worn(
    bucket,
    grant,
    head,
    openRecord(head, { places: { [n]: places } }),
  );
  if (!all) return [];
  const open = new Map<number, Set<number>>();
  const [first, last] = [n * MINUTE, (n + 1) * MINUTE - 1];
  for (const { id, parts } of all.shifts)
    for (const [path, from, to] of parts)
      for (let m = Math.max(from, first); m <= Math.min(to, last); m++)
        if (all.readers.figure(id, m / RATE))
          open.set(path, (open.get(path) ?? new Set()).add(m - first));
  const ends = new Map((paths as PathRow[]).map((p) => [p[0], p]));
  return (rows as MoveMinute[]).flatMap((row) => {
    const moments = open.get(row.id);
    const path = ends.get(row.id);
    if (!moments || !path) return [];
    // From `edge` before the minute to `edge` after it. Before and after the path there is nobody.
    const who = Array.from({ length: MINUTE + 2 * edge }, (_, i) => {
      const m = first - edge + i;
      return m < path[5] || m > path[6]
        ? undefined
        : all.readers.who(row.id, m / RATE);
    });
    const clear = [...moments].filter((i) => {
      const near = who
        .slice(i, i + 2 * edge + 1)
        .filter((w) => w !== undefined);
      return near[0] !== null && new Set(near).size === 1;
    });
    if (!clear.length) return [];
    const kept = new Set(clear);
    const cut = (values: (number | null)[]) =>
      values.map((v, i) => (kept.has(row.from + i) ? v : null));
    return [
      {
        ...{ id: row.id, from: row.from },
        ...{ speed: cut(row.speed), speedOff: cut(row.speedOff) },
        ...{ accel: cut(row.accel), accelOff: cut(row.accelOff) },
      },
    ];
  });
}

/**
 * Whose lines a viewer gets: the one place that says it, for the shifts and for one teammate's list. They are those
 * whose figures the viewer may see. A player on a team with Hone+ whose page asks `more` gets those of everybody on our
 * side, of which only what draws the line is sent. Each comes with its own id, and as sent: counted anew, because an id
 * or a gap would tell of the others. Nothing: nobody's can be told.
 */
async function linesOf(
  bucket: R2Bucket,
  grant: RecordGrant,
  head: Head,
  more: boolean,
) {
  const mates = more && grant.mates === true;
  const all = await worn(
    bucket,
    mates ? { ...grant, figures: grant.ours } : grant,
    head,
    openRecord(head, {}),
  );
  if (!all) return;
  const { shifts, readers } = all;
  const theirs = new Set(readers.players.flat());
  const sent = (s: Shift) =>
    mates
      ? readers.mine.has(s.id) ||
        (theirs.has(s.id) && (s.kind === "skater" || s.kind === "goalie"))
      : theirs.has(s.id);
  const lines = shifts
    .filter(sent)
    .sort((a, b) => a.on - b.on)
    .map((s, i): [shift: number, sent: Shift] => [
      s.id,
      {
        ...s,
        id: i + 1,
        ...(mates && !readers.mine.has(s.id) && { sure: [] }),
        ...(more && readers.mine.has(s.id) && { mine: true as const }),
      },
    ]);
  return { readers, lines };
}

/**
 * The viewer's own shifts, in seconds: those `record=shifts&more=1` marks as theirs. Nothing: they cannot be told.
 */
export async function ownShifts(
  bucket: R2Bucket,
  grant: RecordGrant | undefined,
) {
  const head = grant && (await recordHead(bucket, grant.prefix));
  if (!grant || !head) return;
  const all = await linesOf(bucket, grant, head, true);
  return all?.lines.flatMap(([, { mine, on, off }]) =>
    mine ? [{ from: on / RATE, to: off / RATE }] : [],
  );
}

/**
 * When the one in a sweater of ours was on: of `linesOf`, so the same ids as `record=shifts&more=1`, in seconds, and
 * nothing counted. Empty for a number that is nobody's to this viewer, and for one two wear at once.
 */
function shiftsIn(
  all: Awaited<ReturnType<typeof linesOf>>,
  color: number | null,
  number: number,
) {
  if (!all || all.readers.twice.some(([c, n]) => c === color && n === number))
    return [];
  const sweater = all.readers.sweaters.find(
    (s) => s.color === color && s.number === number,
  );
  const ids = new Set(sweater?.shifts);
  return all.lines.flatMap(([shift, { id, on, off }]) =>
    ids.has(shift) ? [{ shift: id, from: on / RATE, to: off / RATE }] : [],
  );
}

/**
 * A play about one player only to who may see their figures. In the team's plays everybody else has no name.
 * `from` and `to` are where to watch it. They are no measure: an attack's length is not to be shown or counted.
 */
function playsFor(all: Worn | undefined, plays: Play[]) {
  return plays.flatMap((play) => {
    const his = (path: number) => {
      if (!all) return false;
      for (let m = play.from; m <= play.to; m++)
        if (!all.readers.theirs(path, m / RATE)) return false;
      return true;
    };
    if (play.about !== null && !his(play.about)) return [];
    const who = Object.entries(play.who).filter(([, path]) => his(path));
    return [{ ...play, who: Object.fromEntries(who) }];
  });
}

/** Who could have the puck, as `playsFor`: a path only to who may see its figures. */
function puckFor(all: Worn | undefined, puck: PuckMinute, n: number) {
  const his = (path: number, first: number, last: number) => {
    if (!all) return false;
    for (let m = n * MINUTE + first; m <= n * MINUTE + last; m++)
      if (!all.readers.theirs(path, m / RATE)) return false;
    return true;
  };
  return {
    runs: puck.runs,
    who: puck.who.filter(([first, last, path]) => his(path, first, last)),
    bends: puck.bends.map(([at, x, y, why, path]) => [
      ...[at, x, y, why],
      path !== null && his(path, at, at) ? path : null,
    ]),
  };
}

/**
 * What a viewer gets of a game's record: `head`, `names`, `mate`, a minute of `numbers` or `body`, or a file of a part in its packed form.
 * Everything is checked before a place in the storage is worked out, and nothing says how a part was made. `bodies` says
 * who is in the bodies this viewer gets, and is asked again after the last read; `named` who wears which number.
 */
export async function recordResponse(
  bucket: R2Bucket,
  grant: RecordGrant | undefined,
  query: URLSearchParams,
  bodies: () => BodyGrant | undefined,
  named: () => { prefix: string; named: Named[] } | undefined = () => undefined,
): Promise<Response> {
  const name = query.get("record");
  const minute = query.get("minute");
  const byMinute =
    name === "numbers" ||
    name === "body" ||
    (isSent(name) && PARTS[name].minutes);
  if (
    !grant ||
    !(
      name === "head" ||
      name === "names" ||
      name === "mate" ||
      byMinute ||
      isSent(name)
    ) ||
    [...query.keys()].some(
      (k) =>
        !(name === "mate" && sweaterWords.includes(k)) && !words.includes(k),
    ) ||
    [...query.keys()].some((k) => query.getAll(k).length > 1) ||
    (name === "mate" &&
      !(
        /^[ab]$/.test(query.get("side") ?? "") &&
        /^(?:0|[1-9]\d?)$/.test(query.get("number") ?? "")
      )) ||
    (byMinute ? !/^(?:0|[1-9]\d{0,2})$/.test(minute ?? "") : minute !== null)
  )
    return missing();
  if (!sameMaking(query.get("make"), grant.made)) return changed();
  const { prefix } = grant;
  // The film is still theirs, with another reading: the page asks for it anew.
  const gone = (now?: { prefix: string }) => (now ? changed() : missing());
  if (name === "body" && !bodies()) return missing();
  const head = await recordHead(bucket, prefix);
  if (!head) return missing();
  const n = Number(minute ?? 0);
  const files =
    head.parts[
      name === "head" ||
      name === "names" ||
      name === "mate" ||
      name === "numbers"
        ? "places"
        : name
    ]?.files;
  if (n >= (files ?? 0)) return missing();
  if (name === "body") {
    const read = await recordPart(bucket, prefix, head, name, n);
    const now = bodies();
    if (now?.prefix !== prefix) return gone(now);
    if (!read) return missing();
    const { v, rows } = read as BodyFile;
    return packed({
      v,
      rows: rows.filter((row) => !now.withheld.includes(row.id)),
    });
  }
  if (name === "numbers") {
    const paths = await recordPart(bucket, prefix, head, "paths");
    if (!paths) return missing();
    // Never the whole game at once: that is everybody's ice time, ready to add up.
    return told(await numbersIn(bucket, grant, head, paths as PathRow[], n));
  }
  if (name === "names") {
    const all = await worn(bucket, grant, head, openRecord(head, {}));
    const now = named();
    if (now?.prefix !== prefix) return gone(now);
    return told(namesFor(all, now.named, head.sides));
  }
  if (name === "mate") {
    const side = query.get("side") as "a" | "b";
    return told(
      shiftsIn(
        await linesOf(bucket, grant, head, true),
        head.sides[side],
        Number(query.get("number")),
      ),
    );
  }
  if (name === "shifts") {
    const all = await linesOf(bucket, grant, head, query.has("more"));
    return all ? packed(all.lines.map(([, sent]) => sent)) : missing();
  }
  if (name === "movement") {
    const rows = await movement(bucket, grant, head, n);
    return rows ? packed(rows) : missing();
  }
  if (name === "head" || name === "plays" || name === "puck") {
    const record = openRecord(head, {});
    // A page from before these were sent refuses a field it does not know.
    const more = query.has("more");
    const all = await worn(bucket, grant, head, record);
    if (name === "head")
      return told({
        ...sentHead(head),
        figures: all?.readers.paths ?? [],
        ...(more && {
          own: all?.readers.own ?? [],
          twice: all?.readers.twice ?? [],
          cuts: all?.readers.cuts ?? [],
        }),
        today: all?.readers.today ?? (grant.today === "all" ? "all" : []),
      });
    if (name === "puck") {
      const puck = await recordPart(bucket, prefix, head, "puck", n);
      return puck ? packed(puckFor(all, puck as PuckMinute, n)) : missing();
    }
    const plays = await recordPart(bucket, prefix, head, "plays");
    return plays ? packed(playsFor(all, plays as Play[])) : missing();
  }
  const data = await partFile(bucket, prefix, head, name, n);
  const read = data && unpackPart(name, data, head).catch(() => undefined);
  return data && (await read) ? file(data) : missing();
}
