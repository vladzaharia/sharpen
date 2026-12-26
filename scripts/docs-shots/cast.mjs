import { ICE_OWLS, player, SUB_GOALIES } from "../../src/review/cast.ts";

/** The club every shot shares, the same as the marketing page: Owls Hockey, its two teams and their players. */
export const server = { id: "100000000000000002", name: "Owls Hockey" };
export const teams = {
  ice: {
    id: "t1",
    name: "Ice Owls",
    color: "#7fd6f7",
    jerseyColors: {
      home: { primary: "#0d2744", secondary: "#7fd6f7" },
      away: { primary: "#ffffff", secondary: "#0d2744" },
    },
  },
  barn: { id: "t2", name: "Barn Owls", color: "#d97706" },
};
/** One crest per team in every picture, the drawings Home shows. A logo goes by its team's name or its emoji's id. */
const emojiCrests = { "100000000000000007": "ice-owls" };
export const crestFile = (logo) =>
  new URL(
    `../../web/site/home/art/${emojiCrests[logo] ?? logo}.svg`,
    import.meta.url,
  );
/** Every name and number is the cast's own; this file only says who plays where. */
const own = (name) => player([...ICE_OWLS, ...SUB_GOALIES], name);
/** [id, name, number, positions, jersey line] */
export const roster = [
  ["p1", "Hollander", ["C", "W"], "captain"],
  ["p2", "Dunlop", ["W"], "player"],
  ["p3", "Shoresy", ["W", "C"], "player"],
  ["p4", "Moreau", ["W"], "player"],
  ["p5", "Germaine", ["C"], "player"],
  ["p6", "Jonesy", ["W", "D"], "player"],
  ["p7", "Dolo", ["D"], "alternate"],
  ["p8", "Hitch", ["D"], "alternate"],
  ["p9", "Reed", ["D"], "player"],
  ["p10", "Conway", ["D", "W"], "player"],
  ["p11", "Braden", ["W", "C"], "player"],
  ["p12", "Goldberg", ["G"], "player"],
].map(([id, name, positions, jersey]) => [
  id,
  name,
  own(name).number,
  positions,
  jersey,
]);
export const people = roster.map(([id, name, number]) => ({
  id,
  name,
  number,
  discordId: `d${id}`,
  suspended: false,
  played: [],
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
