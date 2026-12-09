import bondSample from "./fixtures/stick-puck/bond.json";
import krakenSample from "./fixtures/stick-puck/kraken.json";
import rectimesSample from "./fixtures/stick-puck/rectimes.json";
import snokingSample from "./fixtures/stick-puck/snoking.json";

/** Fresh copies of the trimmed real responses, safe to edit in a test. */
const copy = <T>(value: T): T => structuredClone(value);
export const krakenDoc = () => copy(krakenSample);
export const snokingDoc = () => copy(snokingSample);
export const rectimesBookings = () => copy(rectimesSample);
export const bondSlots = () => copy(bondSample);

/** A Bond schedule page: the slots array inside a payload cut into `chunks` pushes. */
export function bondPage(slots: unknown[], chunks = 2): string {
  const payload = `0:["$","div",null,{"orgIds":[417],"slots":${JSON.stringify(slots)},"tail":true}]`;
  const size = Math.ceil(payload.length / chunks);
  const pieces: string[] = [];
  for (let i = 0; i < payload.length; i += size)
    pieces.push(payload.slice(i, i + size));
  return `<html><body>${pieces
    .map(
      (piece) =>
        `<script>self.__next_f.push([1,${JSON.stringify(piece)}])</script>`,
    )
    .join("")}</body></html>`;
}
