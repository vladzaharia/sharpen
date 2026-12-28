/** The texts of a rule that carry vectors: the whole entry, then each sentence under its title. No imports: the generator script reads this too. */
export function ruleTexts(entry: { title: string; body: string }) {
  const sentences = entry.body.split(/(?<=[.?!])\s+/u).filter(Boolean);
  const whole = `${entry.title}. ${entry.body}`;
  // One sentence is the whole entry again.
  return sentences.length > 1
    ? [whole, ...sentences.map((one) => `${entry.title}. ${one}`)]
    : [whole];
}

export const VECTOR_MODEL = "@cf/baai/bge-m3";
export const VECTOR_SIZE = 1024;

export async function ruleHash(entry: { title: string; body: string }) {
  const bytes = new TextEncoder().encode(`${entry.title}\n${entry.body}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest, 0, 8)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** A vector in a byte a number. Only its direction is read, so each is scaled to its largest number. */
export function packVectors(vectors: readonly (readonly number[])[]) {
  const packed = new Int8Array(vectors.length * VECTOR_SIZE);
  vectors.forEach((vector, at) => {
    const most = vector.reduce((a, v) => Math.max(a, Math.abs(v)), 0) || 1;
    for (let i = 0; i < VECTOR_SIZE; i++)
      packed[at * VECTOR_SIZE + i] = Math.round(
        ((vector[i] ?? 0) / most) * 127,
      );
  });
  return packed;
}
