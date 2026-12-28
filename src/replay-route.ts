import { marked } from "./team/coaching/forgotten";
import {
  mapReader,
  recordHead,
  sightingsOf,
  toldRows,
} from "./team/coaching/record/feet";
import type {
  FiguresAnswer,
  SeasonAnswer,
} from "./team/coaching/record/figures";
import {
  chartColor,
  type RecordGrant,
  todayFor,
  toldBy,
} from "./team/coaching/record/grant";
import { madeIn, sameMaking } from "./team/coaching/record/making";
import {
  manifestBytes,
  movieBytes,
  type ReplayIndex,
  validReplayManifest,
} from "./team/coaching/replay-format";
import {
  highlightBytes,
  validHighlights,
} from "./team/coaching/replay-highlights";
import { movement } from "./team/coaching/replay-motion";
import { coversRequired } from "./team/coaching/replay-parent";
import { validPlays } from "./team/coaching/replay-plays";
import { puckBytes, validPuckPaths } from "./team/coaching/replay-puck";
import {
  sightingBytes,
  validSightings,
} from "./team/coaching/replay-sightings";
import {
  type ReplayLocation,
  showsHighlights,
  wholeReplay,
} from "./team/coaching/replays";

export const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};
export const missing = () =>
  Response.json(
    { error: "Replay unavailable." },
    { status: 404, headers: privateHeaders },
  );
/** The page has the film from before another reading of it took the place: it asks for the film anew. */
export const changed = () =>
  Response.json(
    { error: "Film changed. Try again." },
    { status: 409, headers: privateHeaders },
  );

/** No room to work figures out just now: the page then shows none. */
const busy = (status = 503, seconds = 10) =>
  Response.json(
    { error: "Replay unavailable." },
    { status, headers: { ...privateHeaders, "Retry-After": `${seconds}` } },
  );
/** No place to read a record just now: the page asks again. */
export const crowded = () => busy(429, 2);

/**
 * A film's counted numbers: with `number` and `color` that player's where the viewer may see them, else the team's.
 * `ask` answers nothing for a film that is not the viewer's.
 */
export async function figuresResponse(
  query: URLSearchParams,
  ask: (sweater?: {
    number: number;
    color: number;
  }) => Promise<FiguresAnswer | "busy" | "changed" | undefined>,
): Promise<Response> {
  const number = query.get("number"),
    color = query.get("color");
  if (
    ["id", "team", "number", "color", "make"].some(
      (k) => query.getAll(k).length > 1,
    ) ||
    (number === null) !== (color === null) ||
    (number !== null && !/^(?:0|[1-9]\d?)$/.test(number)) ||
    (color !== null && !/^[1-9]\d?$/.test(color))
  )
    return missing();
  const answer = await ask(
    number === null
      ? undefined
      : { number: Number(number), color: Number(color) },
  );
  if (answer === "busy") return crowded();
  if (answer === "changed") return changed();
  return answer
    ? Response.json(answer, { headers: privateHeaders })
    : missing();
}

/** A season's figures. A `person` that is nobody's is for the reader's rank to answer, not an error. */
export async function seasonResponse(
  query: URLSearchParams,
  ask: (of: {
    season?: string;
    person?: string;
  }) => Promise<SeasonAnswer | "busy" | undefined>,
): Promise<Response> {
  if (["team", "season"].some((k) => query.getAll(k).length > 1))
    return missing();
  const answer = await ask({
    season: query.get("season") ?? undefined,
    person: query.get("person") ?? undefined,
  });
  if (answer === "busy") return busy();
  return answer
    ? Response.json(answer, { headers: privateHeaders })
    : missing();
}

const movieHeaders = {
  ...privateHeaders,
  "Accept-Ranges": "bytes",
  "Content-Type": "video/mp4",
};
const validMovieSize = (n: number) =>
  Number.isSafeInteger(n) && n > 0 && n <= movieBytes;

// Convert one inclusive HTTP byte range into a bounded R2 read. Large
// suffixes and end positions clamp to the file, never to a neighboring part.
export function byteRange(value: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value);
  if (!match || !(match[1] || match[2])) return;
  const [, first, last] = match;
  const offset = first ? Number(first) : Math.max(0, size - Number(last));
  const end = first && last ? Math.min(size - 1, Number(last)) : size - 1;
  if (offset <= end) return { offset, length: end - offset + 1 };
}

// The caller has already authorized the entire movie. Stream the R2 body
// directly so cancelling a seek also cancels the underlying read.
export async function movieResponse(
  bucket: R2Bucket,
  key: string,
  range: string | null,
): Promise<Response | undefined> {
  if (range === null) {
    const file = await bucket.get(key);
    if (!file) return;
    if (!validMovieSize(file.size)) {
      await file.body.cancel();
      return;
    }
    return new Response(file.body, {
      headers: { ...movieHeaders, "Content-Length": String(file.size) },
    });
  }
  const head = await bucket.head(key);
  if (!head || !validMovieSize(head.size) || !head.etag) return;
  const slice = byteRange(range, head.size);
  if (!slice)
    return new Response(null, {
      status: 416,
      headers: {
        ...privateHeaders,
        "Accept-Ranges": "bytes",
        "Content-Range": `bytes */${head.size}`,
        "Content-Length": "0",
      },
    });
  const file = await bucket.get(key, {
    onlyIf: { etagMatches: head.etag },
    range: slice,
  });
  if (!file || !("body" in file)) return;
  const actual = file.range;
  if (
    file.size !== head.size ||
    file.etag !== head.etag ||
    !actual ||
    !("offset" in actual) ||
    actual.offset !== slice.offset ||
    actual.length !== slice.length
  ) {
    await file.body.cancel();
    return;
  }
  return new Response(file.body, {
    status: 206,
    headers: {
      ...movieHeaders,
      "Content-Range": `bytes ${slice.offset}-${slice.offset + slice.length - 1}/${file.size}`,
      "Content-Length": String(slice.length),
    },
  });
}

export async function metadata(
  bucket: R2Bucket,
  path: string,
  limit: number,
): Promise<unknown> {
  const file = await bucket.get(path);
  if (!file) return;
  if (file.size < 1 || file.size > limit) {
    await file.body.cancel();
    return;
  }
  return file.json().catch(() => undefined);
}

/** Only a word beside the film: a read that fails or takes long says no, and never holds the film. */
async function hasRecord(bucket: R2Bucket, prefix: string) {
  const over = new AbortController();
  try {
    return await Promise.race([
      recordHead(bucket, prefix).then((head) => !!head?.parts.places.files),
      scheduler.wait(1000, { signal: over.signal }).then(() => false),
    ]);
  } catch {
    return false;
  } finally {
    over.abort();
  }
}

// A fresh Workshop grant is required for every object, even during a seek.
// Part numbers are resolved against the same authorized window as the index.
// Digits, jumps and one sweater's motion also need the grant of the record:
// without it nobody's number is told.
export async function replayResponse(
  bucket: R2Bucket,
  loc: ReplayLocation | undefined,
  query: URLSearchParams,
  range: string | null = null,
  grant?: RecordGrant,
): Promise<Response> {
  if (!loc) return missing();
  const { prefix, seconds, window } = loc;
  // The movie and what was said of it stay with the film; its maps and its record are of the reading that stands.
  const reading = madeIn(loc);
  const part = query.get("part");
  const map = query.get("map");
  const tracks = query.get("tracks");
  const plays = query.get("plays");
  const sightings = query.get("sightings");
  const motion = query.get("motion"),
    jersey = query.get("jersey"),
    color = query.get("color");
  const highlights = query.get("highlights");
  const puck = query.get("puck");
  const goals = query.get("goals");
  // Only Workshop can grant a full replay. An own-game clip can resolve
  // to the same archive without a window, but cannot request shirts.
  const full = wholeReplay(loc) && (loc.history || loc.expected?.mapped);
  if (
    [
      "id",
      "team",
      "part",
      "map",
      "tracks",
      "plays",
      "sightings",
      "motion",
      "jersey",
      "color",
      "highlights",
      "puck",
      "goals",
      "make",
    ].some((k) => query.getAll(k).length > 1) ||
    query.has("record") ||
    query.has("minute") ||
    (motion === null
      ? jersey !== null || color !== null
      : motion !== "1" ||
        !full ||
        part === null ||
        map !== null ||
        plays !== null ||
        sightings !== null ||
        highlights !== null ||
        !/^(?:0|[1-9]\d?)$/.test(jersey ?? "") ||
        !/^[1-9]\d?$/.test(color ?? "") ||
        !grant ||
        !todayFor(grant, Number(jersey), Number(color))) ||
    (puck !== null && (puck !== "1" || highlights !== "1" || !full)) ||
    (highlights !== null &&
      (highlights !== "1" ||
        !showsHighlights(loc) ||
        part !== null ||
        sightings !== null ||
        plays !== null)) ||
    (goals !== null &&
      (goals !== "1" ||
        !loc.goals ||
        [part, map, tracks, plays, sightings, motion, highlights].some(
          (asked) => asked !== null,
        ))) ||
    (map !== null && (map !== "1" || part === null)) ||
    (tracks !== null && (tracks !== "1" || map !== "1")) ||
    (part !== null && !/^(?:0|[1-9]\d{0,3})$/.test(part)) ||
    (sightings !== null &&
      (sightings !== "1" || !full || part !== null || plays !== null)) ||
    (plays !== null && (plays !== "1" || !loc.history || part !== null))
  )
    return missing();
  if ((map || motion || sightings) && !sameMaking(query.get("make"), loc.made))
    return changed();
  const first = [part, plays, sightings, highlights, motion, goals].every(
    (asked) => asked === null,
  );
  const [manifest, there] = await Promise.all([
    metadata(
      bucket,
      loc.master ? `${prefix}master.json` : `${reading}index.json`,
      manifestBytes,
    ),
    first && wholeReplay(loc) && hasRecord(bucket, reading),
  ]);
  if (
    !validReplayManifest(manifest) ||
    manifest.seconds !== seconds ||
    (loc.expected &&
      (manifest.parts.length !== loc.expected.parts ||
        !!manifest.lens !== loc.expected.mapped))
  )
    return missing();
  const index: ReplayIndex = {
    ...manifest,
    parts: manifest.parts
      .map((span, index) => ({ ...span, index }))
      .filter(
        (p) =>
          !window ||
          (p.start >= window.start - 1e-6 &&
            p.start + p.seconds <= window.end + 1e-6),
      ),
  };
  if (!index.parts.length || !coversRequired(index.parts, loc.required))
    return missing();
  if (goals) return Response.json(loc.goals, { headers: privateHeaders });
  const told = grant ? toldBy(grant) : { rows: [], marks: [] };
  const read = mapReader(bucket, reading, told, (key, limit) =>
    metadata(bucket, key, limit),
  );
  if (motion) {
    const page = await movement(
      index,
      Number(part),
      Number(jersey),
      Number(color),
      async (n) => {
        const span = index.parts[n];
        return span && read(span);
      },
    );
    return page ? Response.json(page, { headers: privateHeaders }) : missing();
  }
  if (highlights) {
    const items = await metadata(
      bucket,
      `${prefix}highlights.json`,
      highlightBytes,
    );
    const markers = validHighlights(items, index) ? items : [];
    if (!puck) return Response.json(markers, { headers: privateHeaders });
    if (!index.lens) return missing();
    const paths = await metadata(bucket, `${prefix}puck.json`, puckBytes);
    return Response.json(
      {
        highlights: markers,
        puckPaths: validPuckPaths(paths, index) ? paths : [],
      },
      { headers: privateHeaders },
    );
  }
  if (sightings) {
    if (!index.lens || !grant) return missing();
    // The page offers no chart that would be refused.
    const color = chartColor(grant);
    const headers =
      color === undefined
        ? privateHeaders
        : { ...privateHeaders, "X-Replay-Chart-Color": String(color) };
    const head = await recordHead(bucket, reading);
    const rows = await toldRows(bucket, reading, told, head);
    if (rows)
      return Response.json(sightingsOf(rows, manifest.parts), { headers });
    const list = await metadata(
      bucket,
      `${reading}sightings.json`,
      sightingBytes,
    );
    return Response.json(
      validSightings(list, manifest)
        ? list.filter(
            ([, jersey, color]) => !marked(told.marks, jersey, color ?? 0),
          )
        : [],
      { headers },
    );
  }
  if (plays) {
    const list = await metadata(bucket, `${prefix}plays.json`, manifestBytes);
    if (!validPlays(list, seconds)) return missing();
    return Response.json(list, { headers: privateHeaders });
  }
  if (part === null)
    return Response.json(index, {
      headers: {
        ...privateHeaders,
        // The page keeps room for the record before it asks for it. No more than `record=head` says.
        ...(there && { "X-Replay-Record": "1" }),
        ...(loc.made && { "X-Replay-Making": loc.made }),
        ...(showsHighlights(loc) && {
          "X-Replay-Highlights": "1",
          ...(full && index.lens && { "X-Replay-Puck": "1" }),
        }),
        ...(loc.goals && { "X-Replay-Goals": "1" }),
      },
    });
  const selected = index.parts.find((p) => p.index === Number(part));
  if (!selected) return missing();
  if (map) {
    if (!index.lens || selected.plain) return missing();
    const ticks = await read(selected);
    if (!ticks) return missing();
    if (!tracks || !full) {
      // The parsed map belongs only to this response. Validate before trimming.
      for (const tick of ticks)
        for (const spot of tick[4] ?? []) {
          if (spot.length === 15) spot[8] = 0;
          spot.length = 12;
        }
    }
    return Response.json(ticks, { headers: privateHeaders });
  }
  return (
    (await movieResponse(bucket, `${prefix}${part}.mp4`, range)) ?? missing()
  );
}
