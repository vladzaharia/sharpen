/** Deliver chunks up to the byte limit. Null means the next chunk exceeded it. */
export async function readBodyChunks(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
  consume: (chunk: Uint8Array) => void,
): Promise<number | null> {
  const reader = body?.getReader();
  if (!reader) return 0;
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return total;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        return null;
      }
      if (value.byteLength) consume(value);
    }
  } finally {
    reader.releaseLock();
  }
}

export async function readBody(
  response: Response,
  limit: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const chunks: Uint8Array[] = [];
  const size = await readBodyChunks(response.body, limit, (chunk) =>
    chunks.push(chunk),
  );
  if (size === null) return null;
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}
