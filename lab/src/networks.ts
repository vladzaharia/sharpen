import {
  type LiveNet,
  maxForm,
  maxNetwork,
  type Net,
  type TaughtPart,
  type Word,
} from "../../src/team/coaching/places/networks";
import openSet from "../../video/open-set.json";
import rules from "../../video/teach/rules.json";
import manifest from "../../video/weights.json";
import { PARTS, type Part } from "./rules";
import { fields, hash, oneOf, Refusal, several, whole } from "./shape";

// Which network of each part is live: the released one of video/weights.json, the floor, or one that teaching put
// over it. Rounds move it (rounds.ts).

const DAY = 24 * 60 * 60_000;
/** Between two switches of one part. */
const APART = 14 * DAY;

/** The store says `puck` where the app and weights.json say `puck-judge`. */
const nameOf = (part: Part) => rules.parts[part].weights as TaughtPart;
export const weightsOf = (part: Part) => manifest[nameOf(part)];

/**
 * The first network of each part. A trial's third reading is made with it, whatever is released since, so that what
 * each step loses does not add up. Its entry and file stay in video/weights.json.
 */
const FIRST: Record<Part, string> = {
  numbers: "1eecce6077ba547a7fbfb4548873f9f2427d7b94ee8dc9e1d1de67f06bb352f9",
  puck: "d34d590ff3ee91a3b3350ba05186cfb23527df4afd7b71acbf2b5fd1178cc089",
};

/** A network of video/weights.json. */
function listed(part: Part, sha256: string): Net {
  const { versions } = weightsOf(part);
  const { bytes, chip } = (
    versions as Record<string, { bytes: number; chip?: Net["form"] }>
  )[sha256] as { bytes: number; chip?: Net["form"] };
  const form = part === "numbers" && chip;
  return {
    sha256,
    bytes,
    ...(form && { form: { sha256: form.sha256, bytes: form.bytes } }),
  };
}
export const floorOf = (part: Part) => listed(part, weightsOf(part).live);
export const firstOf = (part: Part) => listed(part, FIRST[part]);

/** What the app says, checked in every field. */
export function wordOf(value: unknown): Word {
  const said = fields(value, ["v", "word", "failed", "counted"]);
  if (said.v !== 1) throw new Refusal("bad_request", 400);
  const failed = several(said.failed, 4).map((one) => {
    const row = fields(one, ["part", "sha256", "inRow"]);
    return {
      part: oneOf(row.part, PARTS.map(nameOf)),
      sha256: hash(row.sha256),
      inRow: whole(row.inRow, 0, Number.MAX_SAFE_INTEGER),
    };
  });
  let counted: Word["counted"] = null;
  if (said.counted !== null) {
    const one = fields(said.counted, ["sha256", "set", "share", "cuts"]);
    const share = one.share;
    if (typeof share !== "number" || !(share >= 0 && share <= 100))
      throw new Refusal("bad_request", 400);
    counted = {
      sha256: hash(one.sha256),
      set: hash(one.set),
      share,
      cuts: whole(one.cuts, 0, 10_000_000),
    };
  }
  return {
    v: 1,
    word: oneOf(said.word, ["itself", "released"]),
    failed,
    counted,
  };
}
export const partOf = (name: TaughtPart) =>
  PARTS.find((part) => nameOf(part) === name) as Part;

/**
 * Whether a count is of the open test set that is released, and whether its share is enough of it. A share of another set
 * says nothing: null.
 */
export const isEnough = ({
  share,
  set,
}: {
  share: number | null;
  set: string | null;
}): boolean | null =>
  share === null || set !== openSet.sha256 ? null : share >= openSet.least;

/** Why a round that passed its trial does not go live yet, by the first thing that is missing. */
export type Missing =
  | "trial"
  | "floor"
  | "size"
  | "form"
  | "count"
  | "days"
  | "watch"
  | "app"
  | "word"
  | "taken_out";
export function missingOf(
  round: {
    part: Part;
    state: string;
    onnx: string | null;
    onnx_bytes: number | null;
    form: string | null;
    form_bytes: number | null;
    form_at: number | null;
    /** What the app counted of it, and on which open test set. */
    share: number | null;
    count_set: string | null;
    /** When its trial said yes. */
    yes_at: number | null;
  },
  now: number,
  {
    said,
    lastSwitch,
    watched,
    unmarked,
    gone,
  }: {
    said: Said | null;
    /** Of this part. */
    lastSwitch: number | null;
    /** A round of either part is in its watch. */
    watched: boolean;
    /** Its network never saw a game that was taken out. */
    unmarked: boolean;
    /** A release or a way back took what it was tried against. */
    gone: boolean;
  },
): Missing | null {
  if (round.state !== "trial" || round.yes_at === null) return "trial";
  if (gone) return "floor";
  if (!round.onnx_bytes || round.onnx_bytes > maxNetwork) return "size";
  if (round.part === "numbers") {
    const { form, form_bytes, form_at } = round;
    if (form_at === null || !form || !form_bytes || form_bytes > maxForm)
      return "form";
    const { share, count_set: set } = round;
    if (!isEnough({ share, set })) return "count";
  }
  if (lastSwitch !== null && now - lastSwitch < APART) return "days";
  if (watched) return "watch";
  if (!said || now - said.at > DAY) return "app";
  if (said.word !== "itself") return "word";
  return unmarked ? null : "taken_out";
}

type LiveRow = {
  part: Part;
  onnx: string;
  bytes: number;
  form: string | null;
  form_bytes: number | null;
  floor: string;
  before: string | null;
  since: number;
};
export type Said = { word: Word["word"]; at: number };

export class Live {
  constructor(private readonly sql: SqlStorage) {
    sql.exec(`
      CREATE TABLE IF NOT EXISTS live (
        part TEXT PRIMARY KEY CHECK (part IN ('numbers', 'puck')),
        onnx TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        form TEXT,
        form_bytes INTEGER,
        floor TEXT NOT NULL,
        before TEXT,
        since INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS said (
        one INTEGER PRIMARY KEY CHECK (one = 1),
        word TEXT NOT NULL CHECK (word IN ('itself', 'released')),
        at INTEGER NOT NULL
      ) STRICT;
    `);
  }

  row(part: Part): LiveRow | undefined {
    return this.sql
      .exec<LiveRow>(`SELECT * FROM live WHERE part = ?`, part)
      .toArray()[0];
  }
  /** A row counts only while the floor it stands on is the released one. */
  of(part: Part): { net: Net; since: number; before: Net | null } {
    const row = this.row(part);
    if (row?.floor !== weightsOf(part).live)
      return { net: floorOf(part), since: 0, before: null };
    const { onnx, bytes, form, form_bytes, before, since } = row;
    return {
      net: {
        sha256: onnx,
        bytes,
        ...(form &&
          form_bytes && { form: { sha256: form, bytes: form_bytes } }),
      },
      since,
      before: before ? JSON.parse(before) : null,
    };
  }
  write(
    part: Part,
    { sha256, bytes, form }: Net,
    floor: string,
    before: Net | null,
    since: number,
  ) {
    this.sql.exec(
      `INSERT OR REPLACE INTO live (part, onnx, bytes, form, form_bytes, floor, before, since)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      part,
      sha256,
      bytes,
      form?.sha256 ?? null,
      form?.bytes ?? null,
      floor,
      before && JSON.stringify(before),
      since,
    );
  }

  /** The live network has another form. */
  reform(part: Part, form: string | null, bytes: number | null) {
    this.sql.exec(
      `UPDATE live SET form = ?, form_bytes = ? WHERE part = ?`,
      form,
      bytes,
      part,
    );
  }

  hear(word: Word["word"], at: number) {
    this.sql.exec(
      `INSERT OR REPLACE INTO said (one, word, at) VALUES (1, ?, ?)`,
      word,
      at,
    );
  }
  said(): Said | null {
    return (
      this.sql.exec<Said>(`SELECT word, at FROM said`).toArray()[0] ?? null
    );
  }

  answer(watched: (part: Part) => boolean): LiveNet[] {
    return PARTS.map((part) => {
      const { net, since } = this.of(part);
      return {
        part: nameOf(part),
        floor: weightsOf(part).live,
        net,
        since,
        settled: !watched(part),
      };
    });
  }
}
