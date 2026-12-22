import { metadata, privateHeaders } from "./replay-route";
import {
  manifestBytes,
  type ReplayManifest,
  validReplayManifest,
} from "./team/coaching/replay-format";
import {
  highlightBytes,
  validHighlights,
} from "./team/coaching/replay-highlights";
import { type ReplayLocation, showsHighlights } from "./team/coaching/replays";
import {
  replayStillBytes,
  type StillAsk,
  type StillGrant,
  stillAt,
  validStills,
} from "./team/coaching/stills";

/** What Workshop allowed of one request. */
export type StillGrants = {
  clips: StillGrant[];
  games: { asks: StillAsk[]; replay: ReplayLocation }[];
};
const listBytes = 64 * 1024;

// A highlight is named by its place in the list the same viewer reads.
async function gameStills(
  bucket: R2Bucket,
  { asks, replay }: StillGrants["games"][number],
): Promise<StillGrant[]> {
  if (!showsHighlights(replay)) return [];
  const { prefix, seconds, expected } = replay;
  const [manifest, highlights, pack] = await Promise.all([
    metadata(bucket, `${prefix}index.json`, manifestBytes),
    metadata(bucket, `${prefix}highlights.json`, highlightBytes),
    metadata(bucket, `${prefix}stills.json`, listBytes),
  ]);
  const matches = (index: ReplayManifest) =>
    index.seconds === seconds &&
    (!expected ||
      (index.parts.length === expected.parts &&
        !!index.lens === expected.mapped));
  if (
    !validReplayManifest(manifest) ||
    !matches(manifest) ||
    !validHighlights(highlights, manifest) ||
    !validStills(pack, replayStillBytes, 0, seconds, 2 * highlights.length)
  )
    return [];
  return asks.flatMap(({ id, n, size }) => {
    const found = stillAt(pack, highlights[n]?.at, size);
    return found ? [{ id, key: `${prefix}stills.bin`, ...found }] : [];
  });
}

async function picture(
  bucket: R2Bucket,
  { key, offset, bytes }: StillGrant,
): Promise<string | undefined> {
  const file = await bucket.get(key, { range: { offset, length: bytes } });
  if (!file) return;
  const range = file.range;
  if (
    !range ||
    !("offset" in range) ||
    range.offset !== offset ||
    range.length !== bytes
  ) {
    await file.body.cancel();
    return;
  }
  const data = new Uint8Array(await file.arrayBuffer());
  if (
    data.byteLength !== bytes ||
    data[0] !== 0xff ||
    data[1] !== 0xd8 ||
    data[2] !== 0xff
  )
    return;
  let binary = "";
  for (let i = 0; i < data.length; i += 8192)
    binary += String.fromCharCode(...data.subarray(i, i + 8192));
  return btoa(binary);
}

export async function stillsResponse(
  bucket: R2Bucket,
  { clips, games }: StillGrants,
): Promise<Response> {
  const listed = await Promise.all(
    games.map((game) => gameStills(bucket, game).catch(() => [])),
  );
  const pictures: Record<string, string> = {};
  // Whatever is refused, missing or damaged is left out without a reason.
  await Promise.all(
    [...clips, ...listed.flat()].map(async (grant) => {
      const data = await picture(bucket, grant).catch(() => undefined);
      if (data) pictures[grant.id] = data;
    }),
  );
  return Response.json({ pictures }, { headers: privateHeaders });
}
