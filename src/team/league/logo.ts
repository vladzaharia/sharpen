import { sha256Hex } from "../../sha256.ts";
import { emptyBatch, type FeedResponse, type SyncBatch } from "./provider.ts";

const byteAt = (bytes: Uint8Array, index: number) => bytes[index] ?? -1;

/** A team logo, by magic bytes: the file extension and the content type lie. PNG, JPEG and GIF are usable; BMP, TIFF and anything else are not. */
export function parseLogo(
  file: string,
  leagueTeamRef: string,
  response: FeedResponse,
): SyncBatch {
  const batch = emptyBatch("");
  batch.coverage.complete = true;
  if (response.status === 304) {
    batch.logo = { leagueTeamRef, unchanged: true };
    return batch;
  }
  const unusable = (reason: string): SyncBatch => {
    batch.logo = { leagueTeamRef, unusable: reason };
    return batch;
  };
  if (response.status !== 200) return unusable(`status ${response.status}`);
  const bytes = Uint8Array.from(response.body, (c) => c.charCodeAt(0) & 0xff);
  if (bytes.length === 0) return unusable("empty");
  const b = (i: number) => byteAt(bytes, i);
  let mime: "image/png" | "image/jpeg" | "image/gif" | null = null;
  if (
    b(0) === 0x89 &&
    b(1) === 0x50 &&
    b(2) === 0x4e &&
    b(3) === 0x47 &&
    b(4) === 0x0d &&
    b(5) === 0x0a &&
    b(6) === 0x1a &&
    b(7) === 0x0a
  ) {
    mime = "image/png";
  } else if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) {
    mime = "image/jpeg";
  } else if (
    b(0) === 0x47 &&
    b(1) === 0x49 &&
    b(2) === 0x46 &&
    b(3) === 0x38 &&
    (b(4) === 0x37 || b(4) === 0x39) &&
    b(5) === 0x61
  ) {
    mime = "image/gif";
  }
  if (!mime) {
    if (b(0) === 0x42 && b(1) === 0x4d) return unusable("bmp");
    if (
      (b(0) === 0x49 && b(1) === 0x49 && b(2) === 0x2a && b(3) === 0) ||
      (b(0) === 0x4d && b(1) === 0x4d && b(2) === 0 && b(3) === 0x2a)
    ) {
      return unusable("tiff");
    }
    return unusable("not an image");
  }
  batch.logo = { leagueTeamRef, file, hash: sha256Hex(bytes), mime };
  return batch;
}
