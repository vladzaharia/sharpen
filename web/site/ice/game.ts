import { ICE_OWLS, player } from "../../../src/review/cast.ts";

const owl = (name: string) => player(ICE_OWLS, name);
const called = (...names: string[]) => names.map((name) => owl(name).name);
const worn = (name: string) => Number(owl(name).number);
const last = owl("Conway");

/** One fictional game. Counts exclude goalies in both reply controls. */
export const roster = {
  goalie: called("Goldberg"),
  centers: called("Hollander", "Germaine"),
  wings: called("Dunlop", "Shoresy", "Moreau", "Jonesy"),
  defense: called("Dolo", "Hitch", "Braden", "Reed"),
};

// Number, arrival, shoulder height, lean, taped stick, helmet.
export const team = [
  [worn("Hollander"), 1, 0, -2, 1],
  [worn("Germaine"), 3, 6, 2, 0, "#bacbd6"],
  [worn("Dunlop"), 5, -6, 1],
  [worn("Shoresy"), 7, 2, -2, 1],
  [worn("Moreau"), 9, -2, -3],
  [worn("Conway"), 12, 0, -1],
  [worn("Jonesy"), 10, 5, 3],
  [worn("Braden"), 8, 1, 0, -1],
  [worn("Dolo"), 6, -5, -2, 0, "#bacbd6"],
  [worn("Hitch"), 4, 3, 2],
  [worn("Reed"), 2, -3, -1, -1],
  [worn("Goldberg"), 11, -4, 1],
] as const;
export const answers = [
  { label: "In", value: "In" },
  { label: "Maybe", value: "Maybe" },
  { label: "Out", value: "Out" },
] as const;
export type Reply = (typeof answers)[number]["value"] | null;
export const asReply = (value: string | undefined): Reply =>
  answers.find((option) => value === option.value)?.value ?? null;
export const skaters =
  roster.centers.length + roster.wings.length + roster.defense.length;
export const seats = skaters + roster.goalie.length;

export function result(reply: Reply, arrivals = seats) {
  const joining = reply === "In";
  const count = joining ? seats + 1 : reply ? seats : arrivals;
  const goalies = Number(count >= seats);
  const skating = count - goalies;
  const status = joining
    ? `${last.name} is in`
    : reply === "Maybe"
      ? `${last.name} said Maybe`
      : reply === "Out"
        ? `${last.name} is out`
        : "Players in";
  const tally = `${skating} ${skating === 1 ? "skater" : "skaters"} · ${goalies} ${goalies === 1 ? "goalie" : "goalies"}`;
  const description = `The Ice Owls bench with ${tally.replace(" · ", " and ")}. ${joining ? `${last.name}, number ${last.number}, has taken the open seat.` : `Seat ${last.number} is open.`}`;
  return { joining, count, goalies, skating, status, tally, description };
}
