/** The cast every shot shares, the same as the marketing page: Owls Hockey, its two teams and their players. */
export const server = { id: "100000000000000002", name: "Owls Hockey" };
export const teams = {
  ice: { id: "t1", name: "Ice Owls", color: "#2f6fed" },
  barn: { id: "t2", name: "Barn Owls", color: "#d97706" },
};
/** [id, first name, number, positions, jersey line] */
export const roster = [
  ["p1", "Kim", "19", ["C", "W"], "captain"],
  ["p2", "Sam", "7", ["W"], "alternate"],
  ["p3", "Moe", "12", ["W", "C"], "player"],
  ["p4", "Bo", "8", ["W"], "player"],
  ["p5", "Rae", "9", ["C"], "player"],
  ["p6", "Tay", "17", ["W", "D"], "player"],
  ["p7", "Nik", "4", ["D"], "player"],
  ["p8", "Ola", "2", ["D"], "player"],
  ["p9", "Gus", "55", ["D"], "player"],
  ["p10", "Lu", "27", ["D", "W"], "player"],
  ["p11", "Jo", "22", ["W", "C"], "player"],
  ["p12", "Dee", "31", ["G"], "player"],
];
export const people = roster.map(([id, name, number]) => ({
  id,
  name,
  number,
  discordId: `d${id}`,
  suspended: false,
  issues: [],
}));
/** Where each player stands in the Northshore lineup. */
export const slots = [
  ["G1", "p12", "G", 1],
  ["P1L", "p7", "D", 1],
  ["P1R", "p8", "D", 1],
  ["L1W1", "p2", "W", 1],
  ["L1C", "p1", "C", 1],
  ["L1W2", "p3", "W", 1],
  ["L2W1", "p4", "W", 2],
  ["L2C", "p5", "C", 2],
  ["L2W2", "p6", "W", 2],
  ["P2L", "p9", "D", 2],
  ["P2R", "p10", "D", 2],
  ["S1", "p11", "W", 3],
].map(([slot, personId, position, line]) => ({
  slot,
  personId,
  position,
  line,
  locked: slot === "L1C",
}));
