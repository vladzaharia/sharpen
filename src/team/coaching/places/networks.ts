/** The networks that teaching may change, by their names in video/weights.json. */
export type TaughtPart = "numbers" | "puck-judge";
export type ModelFile = { sha256: string; bytes: number };
export type Net = ModelFile & { form?: ModelFile };
export type LiveNet = {
  part: TaughtPart;
  floor: string; // the released network this row stands on
  net: Net;
  since: number; // ms: the last switch, way back or end of a watch; 0 while only the floor was ever live
  settled: boolean; // false during a watch
};
/** Always both parts, each once. `count`: a number reader to count on the open test set. */
export type Answer = { v: 1; networks: LiveNet[]; count: ModelFile | null };
export type Word = {
  v: 1;
  word: "itself" | "released";
  /** Films in a row in which this network was refused or failed. Films with nothing to read are not in it. */
  failed: { part: TaughtPart; sha256: string; inRow: number }[];
  /** The last count, repeated until another one is asked for. `set`: the open test set it was made on. `share` in
   * percent, two digits. */
  counted: { sha256: string; set: string; share: number; cuts: number } | null;
};
export const maxNetwork = 25_000_000;
export const maxForm = 100_000_000;
export type Networks = { networks(said: Word): Promise<Answer> };
