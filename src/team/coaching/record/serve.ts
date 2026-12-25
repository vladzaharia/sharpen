import { missing, privateHeaders } from "../../../replay-route";
import { type Carried, carry, type NumberRow, sentShifts } from "./carry";
import { partFile, recordHead, recordPart } from "./feet";
import {
  type Head,
  isPart,
  MINUTE,
  type MoveMinute,
  PARTS,
  type Play,
  RATE,
  type Shift,
  sentHead,
} from "./form";
import { figureAt, pathsOf, type RecordGrant, theirs } from "./grant";
import { type GameRecord, openRecord } from "./judge";

const words = ["id", "team", "guild", "record", "minute"];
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

type Worn = { shifts: Shift[]; rows: readonly NumberRow[]; carried: Carried };
/** The numbers on the shifts of a record. Nothing: nobody's figures can be told. */
async function worn(
  bucket: R2Bucket,
  grant: RecordGrant,
  head: Head,
  record: GameRecord,
): Promise<Worn | undefined> {
  const shifts = await recordPart(bucket, grant.prefix, head, "shifts");
  const rows = grant.numbers ?? [];
  if (!shifts) return;
  try {
    const some = shifts as Shift[];
    return { shifts: some, rows, carried: carry(record, some, rows) };
  } catch {
    return;
  }
}

/** Speeds only at moments whose figures the viewer may see. */
async function movement(
  bucket: R2Bucket,
  grant: RecordGrant,
  head: Head,
  n: number,
): Promise<MoveMinute[]> {
  const [places, rows] = await Promise.all([
    recordPart(bucket, grant.prefix, head, "places", n),
    recordPart(bucket, grant.prefix, head, "movement", n),
  ]);
  if (!places || !rows) return [];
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
        if (figureAt(grant, all.carried, id, m / RATE))
          open.set(path, (open.get(path) ?? new Set()).add(m - first));
  return (rows as MoveMinute[]).flatMap((row) => {
    const moments = open.get(row.id);
    if (!moments) return [];
    const cut = (values: (number | null)[]) =>
      values.map((v, i) => (moments.has(row.from + i) ? v : null));
    return [
      {
        ...{ id: row.id, from: row.from },
        ...{ speed: cut(row.speed), speedOff: cut(row.speedOff) },
        ...{ accel: cut(row.accel), accelOff: cut(row.accelOff) },
      },
    ];
  });
}

/** A play about one player only to who may see their figures. In the team's plays everybody else has no name. */
function playsFor(grant: RecordGrant, all: Worn | undefined, plays: Play[]) {
  return plays.flatMap((play) => {
    const his = (path: number) => {
      if (!all) return false;
      for (let m = play.from; m <= play.to; m++)
        if (!theirs(grant, all.carried, path, m / RATE)) return false;
      return true;
    };
    if (play.about !== null && !his(play.about)) return [];
    const who = Object.entries(play.who).filter(([, path]) => his(path));
    return [{ ...play, who: Object.fromEntries(who) }];
  });
}

/**
 * What a viewer gets of a game's record: `head`, `numbers`, or a file of a part in its packed form. Everything is
 * checked before a place in the storage is worked out, and nothing says how a part was made.
 */
export async function recordResponse(
  bucket: R2Bucket,
  grant: RecordGrant | undefined,
  query: URLSearchParams,
): Promise<Response> {
  const name = query.get("record");
  const minute = query.get("minute");
  const byMinute = isPart(name) && PARTS[name].minutes;
  if (
    !grant ||
    !(name === "head" || name === "numbers" || isPart(name)) ||
    [...query.keys()].some(
      (k) => !words.includes(k) || query.getAll(k).length > 1,
    ) ||
    (byMinute ? !/^(?:0|[1-9]\d{0,2})$/.test(minute ?? "") : minute !== null)
  )
    return missing();
  const rows = grant.numbers ?? [];
  // Also for a film without a record.
  if (name === "numbers")
    return told(
      rows.flatMap(([path, number, color, , sure, first, last]) =>
        path && number !== null && color
          ? [[path, number, color, first, last, sure]]
          : [],
      ),
    );
  const { prefix } = grant;
  const head = await recordHead(bucket, prefix);
  if (!head) return missing();
  const n = Number(minute ?? 0);
  if (name !== "head" && n >= (head.parts[name]?.files ?? 0)) return missing();
  if (name === "movement")
    return packed(await movement(bucket, grant, head, n));
  if (name === "head" || name === "shifts" || name === "plays") {
    const record = openRecord(head, {});
    const all = await worn(bucket, grant, head, record);
    if (name === "head") {
      const paths = (figures: RecordGrant["figures"]) =>
        all ? pathsOf(figures, all.carried, all.shifts, all.rows) : [];
      return told({
        ...sentHead(head),
        figures: paths(grant.figures),
        today: grant.today === "all" ? "all" : paths(grant.today),
      });
    }
    if (name === "shifts")
      return all ? packed(sentShifts(all.shifts, all.rows, record)) : missing();
    const plays = await recordPart(bucket, prefix, head, "plays");
    return plays ? packed(playsFor(grant, all, plays as Play[])) : missing();
  }
  const data = await partFile(bucket, prefix, head, name, n);
  return data ? file(data) : missing();
}
