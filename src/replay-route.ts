import {
  manifestBytes,
  mapBytes,
  movieBytes,
  type ReplayIndex,
  validReplayManifest,
  validReplayMap,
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
import type { ReplayLocation } from "./team/coaching/replays";

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};
const missing = () =>
  Response.json(
    { error: "Replay unavailable." },
    { status: 404, headers: privateHeaders },
  );

const movieHeaders = {
  ...privateHeaders,
  "Accept-Ranges": "bytes",
  "Content-Type": "video/mp4",
};
const validMovieSize = (n: number) =>
  Number.isSafeInteger(n) && n > 0 && n <= movieBytes;

// Convert one inclusive HTTP byte range into a bounded R2 read. Large
// suffixes and end positions clamp to the file, never to a neighboring part.
function byteRange(value: string, size: number) {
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

async function metadata(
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

// A fresh Workshop grant is required for every object, even during a seek.
// Part numbers are resolved against the same authorized window as the index.
export async function replayResponse(
  bucket: R2Bucket,
  loc: ReplayLocation | undefined,
  query: URLSearchParams,
  range: string | null = null,
): Promise<Response> {
  if (!loc) return missing();
  const { prefix, seconds, window } = loc;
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
  // Only Workshop can grant a full replay. An own-game clip can resolve
  // to the same archive without a window, but cannot request shirts.
  const full =
    (loc.history || (loc.fullGame && loc.expected?.mapped)) &&
    !loc.master &&
    !window &&
    !loc.required;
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
    ].some((k) => query.getAll(k).length > 1) ||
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
        !/^[1-9]\d?$/.test(color ?? "")) ||
    (puck !== null && (puck !== "1" || highlights !== "1" || !full)) ||
    (highlights !== null &&
      (highlights !== "1" ||
        (!loc.history && !loc.fullGame) ||
        loc.master ||
        loc.replayOnly ||
        window ||
        loc.required ||
        part !== null ||
        sightings !== null ||
        plays !== null)) ||
    (map !== null && (map !== "1" || part === null)) ||
    (tracks !== null && (tracks !== "1" || map !== "1")) ||
    (part !== null && !/^(?:0|[1-9]\d{0,3})$/.test(part)) ||
    (sightings !== null &&
      (sightings !== "1" || !full || part !== null || plays !== null)) ||
    (plays !== null && (plays !== "1" || !loc.history || part !== null))
  )
    return missing();
  const manifest = await metadata(
    bucket,
    `${prefix}${loc.master ? "master.json" : "index.json"}`,
    manifestBytes,
  );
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
  if (motion) {
    const page = await movement(
      index,
      Number(part),
      Number(jersey),
      Number(color),
      (p) => metadata(bucket, `${prefix}${p}.json`, mapBytes),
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
    if (!index.lens) return missing();
    const list = await metadata(
      bucket,
      `${prefix}sightings.json`,
      sightingBytes,
    );
    return Response.json(validSightings(list, manifest) ? list : [], {
      headers: privateHeaders,
    });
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
        ...((loc.history || loc.fullGame) &&
          !loc.master &&
          !loc.replayOnly &&
          !window &&
          !loc.required && {
            "X-Replay-Highlights": "1",
            ...(full && index.lens && { "X-Replay-Puck": "1" }),
          }),
      },
    });
  const selected = index.parts.find((p) => p.index === Number(part));
  if (!selected) return missing();
  if (map) {
    if (!index.lens || selected.plain) return missing();
    const ticks = await metadata(bucket, `${prefix}${part}.json`, mapBytes);
    if (!validReplayMap(ticks, selected)) return missing();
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
