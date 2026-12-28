// A stored film can be read a second time. The new reading's maps, record and skeletons then stand in the place of the first
// one's, and the paths in them have other numbers. A page keeps to the reading it was opened with: every request names it,
// and once another one stands the page is given a new reader and asks for the film anew.
import { ApiError } from "../../../client";

/** The index of a film says which reading stands. Without the word it is the first. */
export const readingOf = (index: Response) =>
  index.headers.get("X-Replay-Making") ?? "";

/** An outdated page shows nothing it was sent, and no failure either: the new reader's answers take its place. */
const outdated = (signal: AbortSignal) =>
  new Promise<never>((_, stop) => {
    const end = () => stop(signal.reason);
    if (signal.aborted) end();
    else signal.addEventListener("abort", end, { once: true });
  });

/**
 * Keeps every film to one reading. `index` asks for a film's index; `moved` is told once another reading than the known one
 * stands, and gives the page a new reader.
 */
export function oneReading(
  index: (id: string, signal?: AbortSignal) => Promise<Response>,
  moved: () => void,
) {
  const known = new Map<string, string>();
  /** False: the page has another reading of this film already. */
  const holds = (id: string, reading: string) => {
    if (!known.has(id)) known.set(id, reading);
    if (known.get(id) === reading) return true;
    moved();
    return false;
  };
  const open = async (id: string, signal: AbortSignal) => {
    const answer = await index(id, signal);
    return holds(id, readingOf(answer)) ? answer : outdated(signal);
  };
  /** A request without a signal is a write: it is sent once, and its refusal is always told. */
  const ask = async <T>(
    id: string,
    send: (make?: string) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> => {
    const reading = known.get(id);
    try {
      const answer = await send(reading || undefined);
      return holds(id, reading ?? "") || !signal ? answer : outdated(signal);
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 409)) throw error;
      // Meanwhile another request may have learned what stands.
      if (known.get(id) === reading) {
        const now = await index(id, signal).then(readingOf, () => undefined);
        if (now !== undefined && !holds(id, now) && signal)
          return outdated(signal);
      }
      // The first request of a page can come before the film's index.
      if (signal && reading === undefined && known.get(id))
        return ask(id, send, signal);
      throw error;
    }
  };
  return { open, ask };
}
