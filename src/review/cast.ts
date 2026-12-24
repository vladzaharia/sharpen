/**
 * The one cast of example players. One person, one team, one number. Surnames
 * only. Plain data with no imports: pages, scripts and tests all read it. Each
 * list is exported on its own, so a bundle carries only the ones it asks for.
 */
export type CastPlayer = {
  name: string;
  number: string;
  position: "C" | "W" | "D" | "G";
  captain?: "C" | "A";
  full?: string;
};

export const ICE_OWLS = [
  { name: "Dunlop", number: "7", position: "W" },
  {
    name: "Hollander",
    number: "24",
    position: "C",
    captain: "C",
    full: "Shane Hollander",
  },
  { name: "Shoresy", number: "69", position: "W" },
  { name: "Moreau", number: "18", position: "W" },
  { name: "Germaine", number: "00", position: "C" },
  { name: "Jonesy", number: "74", position: "W" },
  { name: "Dolo", number: "3", position: "D", captain: "A" },
  { name: "Hitch", number: "14", position: "D", captain: "A" },
  { name: "Reed", number: "44", position: "D" },
  { name: "Conway", number: "96", position: "D" },
  { name: "Braden", number: "10", position: "W" },
  { name: "Wu", number: "16", position: "W" },
  { name: "Averman", number: "4", position: "D" },
  { name: "Tyler", number: "56", position: "D" },
  { name: "Mendoza", number: "22", position: "C" },
  { name: "Goldberg", number: "33", position: "G" },
  { name: "Michaels", number: "19", position: "G" },
] as const satisfies readonly CastPlayer[];

export const BARN_OWLS = [
  { name: "Sanguinet", number: "14", position: "C", captain: "C" },
  { name: "Goody", number: "4", position: "D", captain: "A" },
  { name: "Fish", number: "5", position: "D", captain: "A" },
  { name: "Schmidt", number: "6", position: "D" },
  { name: "Phillips", number: "7", position: "W" },
  { name: "Boone", number: "8", position: "W" },
  { name: "Somerfeld", number: "9", position: "C" },
  { name: "Frankie", number: "10", position: "W" },
  { name: "Whitey", number: "13", position: "W" },
  { name: "Campbell", number: "17", position: "C" },
  { name: "Brink", number: "18", position: "D" },
  { name: "Holder", number: "24", position: "W" },
  { name: "Oliver", number: "27", position: "D" },
  { name: "Stevens", number: "1", position: "G" },
  { name: "Hughes", number: "30", position: "G" },
] as const satisfies readonly CastPlayer[];

export const NORTHSHORE = [
  { name: "Rozanov", number: "81", position: "C", captain: "C" },
  { name: "Hunter", number: "21", position: "C", captain: "A" },
  { name: "Boiziau", number: "16", position: "D", captain: "A" },
  { name: "Pike", number: "35", position: "W" },
  { name: "Haas", number: "11", position: "W" },
  { name: "Marlow", number: "17", position: "W" },
  { name: "Boodram", number: "27", position: "W" },
  { name: "Barrett", number: "12", position: "W" },
  { name: "Vaughan", number: "8", position: "W" },
  { name: "Huff", number: "4", position: "D" },
  { name: "Dykstra", number: "5", position: "D" },
  { name: "Hayes", number: "30", position: "G" },
  { name: "Bennett", number: "31", position: "G" },
] as const satisfies readonly CastPlayer[];

export const FOG_HAWKS = [
  { name: "Upton", number: "12", position: "C", captain: "C" },
  { name: "Ahern", number: "6", position: "W", captain: "A" },
  { name: "Drouin", number: "14", position: "D", captain: "A" },
  { name: "Wanchuk", number: "2", position: "D" },
  { name: "Carlson", number: "3", position: "D" },
  { name: "Charlebois", number: "5", position: "D" },
  { name: "Bergeron", number: "8", position: "C" },
  { name: "Youngblood", number: "10", position: "W" },
  { name: "Sutton", number: "9", position: "W" },
  { name: "Racki", number: "4", position: "W" },
  { name: "Hewitt", number: "17", position: "W" },
  { name: "Lemieux", number: "1", position: "G" },
  { name: "Lebrun", number: "31", position: "G" },
] as const satisfies readonly CastPlayer[];

export const WOLVES = [
  { name: "Stahl", number: "9", position: "C", captain: "C" },
  { name: "Sanderson", number: "27", position: "W", captain: "A" },
  { name: "Glatt", number: "69", position: "D", captain: "A" },
  { name: "Bergmann", number: "2", position: "D" },
  { name: "Amselik", number: "5", position: "D" },
  { name: "Weyden", number: "7", position: "W" },
  { name: "Helgason", number: "12", position: "C" },
  { name: "Hoort", number: "15", position: "W" },
  { name: "Vries", number: "22", position: "W" },
  { name: "LaFlamme", number: "70", position: "D" },
  { name: "Seggi", number: "3", position: "G" },
  { name: "Wesel", number: "8", position: "G" },
] as const satisfies readonly CastPlayer[];

export const LAKERS = [
  { name: "Biebe", number: "10", position: "C", captain: "C" },
  { name: "Banks", number: "9", position: "W", captain: "A" },
  { name: "Marden", number: "17", position: "D", captain: "A" },
  { name: "Lane", number: "3", position: "D" },
  { name: "Weeks", number: "11", position: "W" },
  { name: "B. Winetka", number: "19", position: "W" },
  { name: "Burns", number: "20", position: "C" },
  { name: "Connolly", number: "29", position: "W" },
  { name: "G. Winetka", number: "4", position: "D" },
  { name: "Gilmore", number: "18", position: "W" },
  { name: "Holt", number: "1", position: "G" },
  { name: "Michan", number: "31", position: "G" },
] as const satisfies readonly CastPlayer[];

export const GULLWING_LYNX = [
  { name: "Puddy", number: "30", position: "C", captain: "C" },
  { name: "Benes", number: "9", position: "W", captain: "A" },
  { name: "Algar", number: "11", position: "D", captain: "A" },
  { name: "Kramer", number: "5", position: "W" },
  { name: "Costanza", number: "8", position: "W" },
  { name: "Newman", number: "37", position: "W" },
  { name: "Marsh", number: "4", position: "D" },
  { name: "Broflovski", number: "12", position: "D" },
  { name: "Van Houten", number: "7", position: "C" },
  { name: "B. Simpson", number: "3", position: "W" },
  { name: "L. Simpson", number: "1", position: "G" },
  { name: "Muntz", number: "35", position: "G" },
] as const satisfies readonly CastPlayer[];

/** Goalies with no team, in the order they are asked. */
export const SUB_GOALIES = [
  { name: "Gaffney", number: "6", position: "G", full: "Julie Gaffney" },
  { name: "Belchior", number: "35", position: "G" },
] as const satisfies readonly CastPlayer[];

/**
 * Skaters with no team. Crosby and Gretzky show only in guides, Discord
 * examples and demos, never on the home page or in store pictures.
 */
export const SUB_SKATERS = [
  { name: "Crosby", number: "87", position: "C", captain: "C" },
  { name: "Gretzky", number: "99", position: "C", captain: "C" },
  { name: "Reilly", number: "68", position: "W" },
  { name: "Hall", number: "9", position: "W" },
  { name: "Portman", number: "21", position: "D" },
] as const satisfies readonly CastPlayer[];

export const STAFF = {
  captain: "Hollander",
  alternates: ["Dolo", "Hitch"],
  sharpeners: ["Hans", "Jan"],
  managers: ["Nat", "Ziigwan", "Miigwan"],
  coach: "Bombay",
} as const;

/** The player of a list who has this name. An unknown name is a mistake. */
export function player(team: readonly CastPlayer[], name: string) {
  const found = team.find((one) => one.name === name);
  if (!found) throw new Error(`No ${name} in the cast`);
  return found;
}
