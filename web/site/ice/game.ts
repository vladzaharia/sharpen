/** One fictional game. Counts exclude goalies in both reply controls. */
export const roster = {
  goalie: ["Dee"],
  centers: ["Kim", "Rae"],
  wings: ["Sam", "Moe", "Jo", "Tay"],
  defense: ["Nik", "Ola", "Bo", "Gus"],
} as const;

// Number, arrival, shoulder height, lean, taped stick, helmet.
export const team = [
  [19, 1, 0, -2, 1],
  [9, 3, 6, 2, 0, "#bacbd6"],
  [7, 5, -6, 1],
  [88, 7, 2, -2, 1],
  [12, 9, -2, -3],
  [27, 12, 0, -1],
  [44, 10, 5, 3],
  [14, 8, 1, 0, -1],
  [4, 6, -5, -2, 0, "#bacbd6"],
  [2, 4, 3, 2],
  [55, 2, -3, -1, -1],
  [31, 11, -4, 1],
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
    ? "Lu is in"
    : reply === "Maybe"
      ? "Lu said Maybe"
      : reply === "Out"
        ? "Lu is out"
        : "Players in";
  const tally = `${skating} ${skating === 1 ? "skater" : "skaters"} · ${goalies} ${goalies === 1 ? "goalie" : "goalies"}`;
  const description = `The Ice Owls bench with ${tally.replace(" · ", " and ")}. ${joining ? "Lu, number 27, has taken the open seat." : "Seat 27 is open."}`;
  return { joining, count, goalies, skating, status, tally, description };
}
