export const PART_SIZE = 16 * 1024 * 1024;
export const SOURCE_LIMIT = 8 * 1024 ** 3;

/** One prepaid upload, in millionths of a dollar. Allow 25,000 per decimal
 * GB for transfer and 2,000 for storage (three daily peaks at 18,500/28).
 * Reserve 100 per part and for create, complete, abort and cleanup, including
 * Worker and Workshop requests. Apply the same 1.5x margin as other ingest. */
export function stagingMicros(bytes: number, perIngestMicros: number) {
  const volume = Math.ceil((bytes * 27_000) / 1_000_000_000);
  const requests = (Math.ceil(bytes / PART_SIZE) + 4) * 100;
  return Math.ceil((Math.max(perIngestMicros, volume + requests) * 3) / 2);
}
