// What the record says of our own people: who wears a number. Held in memory
// only, like the rest of the record, and the server alone says what may be told.
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { type Asset, ReadContext, type ReadReplay } from "./context";

type Side = "a" | "b";
export type Name = [side: Side, number: number, name: string];
type Sweater = { side?: Side; number: number | null };

/** Every answer is asked for once. A failure is not one: it may be asked again. */
export function answers(read: ReadReplay) {
  const asked = new Map<string, Promise<unknown>>();
  return (id: string, query: Record<string, string | number>) => {
    const key = `${id} ${new URLSearchParams(query as Record<string, string>)}`;
    let one = asked.get(key);
    if (!one) {
      one = read(
        id,
        query as unknown as Asset,
        new AbortController().signal,
      ).then((answer) => {
        if (!answer.ok) throw new Error("Refused");
        return answer.json();
      });
      asked.set(key, one);
      one.catch(() => asked.delete(key));
    }
    return one;
  };
}

const isNumber = (v: unknown) =>
  Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 99;

/** Out of form: nobody has a name. */
export const namesIn = (v: unknown): Name[] =>
  Array.isArray(v) &&
  v.every(
    (row) =>
      Array.isArray(row) &&
      (row[0] === "a" || row[0] === "b") &&
      isNumber(row[1]) &&
      typeof row[2] === "string" &&
      !!row[2],
  )
    ? (v as Name[])
    : [];

/** The one of ours in a sweater. The other side's number finds nobody. */
export function rowOf(names: readonly Name[], { side, number }: Sweater) {
  return names.find((row) => row[1] === number && (!side || row[0] === side));
}

/** What the room calls one of ours, for the pictures in it. */
export const NameOf = createContext<
  (one: Pick<Sweater, "number"> & { side?: Side }) => string | undefined
>(() => undefined);

/** The names of one game, asked for once the game has a record. */
export function useNames(id: string, offered: boolean) {
  const read = useContext(ReadContext);
  const held = useRef<{ read: ReadReplay; ask: ReturnType<typeof answers> }>(
    undefined,
  );
  if (read && held.current?.read !== read)
    held.current = { read, ask: answers(read) };
  const ask = held.current?.ask;
  const [found, set] = useState<{ id: string; names: Name[] }>();
  useEffect(() => {
    if (!ask || !offered) return;
    let gone = false;
    ask(id, { record: "names", more: 1 }).then(
      (v) => gone || set({ id, names: namesIn(v) }),
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [ask, id, offered]);
  return { ask, names: found?.id === id ? found.names : none };
}
const none: Name[] = [];

/** When a teammate was on the ice, seconds of the film. */
export type Spans = { shift: number; from: number; to: number }[];

/** Out of form: none. */
export const spansIn = (v: unknown): Spans =>
  Array.isArray(v) &&
  v.every(
    (one) =>
      Number.isInteger(one?.shift) &&
      Number.isFinite(one.from) &&
      Number.isFinite(one.to),
  )
    ? (v as Spans)
    : [];

/** A teammate's shifts: nothing is read before they are asked for. An empty
 * answer is held, a failure is not. */
export function useMates(
  ask: ReturnType<typeof answers> | undefined,
  id: string,
) {
  const [found, set] = useState<Record<string, Spans>>({});
  return {
    of: (side: Side, number: number): Spans | undefined =>
      found[`${id} ${side} ${number}`],
    fetch(side: Side, number: number) {
      ask?.(id, { record: "mate", side, number }).then(
        (v) =>
          set((all) => ({ ...all, [`${id} ${side} ${number}`]: spansIn(v) })),
        () => {},
      );
    },
  };
}
