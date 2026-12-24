/** The addresses of the two pages People replaced, and where each one lands now. */

/** A person of an old profile address is named by their Discord account. */
const PROFILE_ADDRESSES = new Set(["/profiles", "/profile"]);

const SHOWS: Record<string, string> = {
  review: "decide",
  suspended: "suspended",
  likely: "likely",
  conflict: "conflict",
  "not-on-league": "not-on-league",
  ignored: "hidden",
};

/** The People address an old one stands for, or null when it is not an old one. */
export function peopleAddress(pathname: string, search: URLSearchParams) {
  const players = pathname === "/players";
  if (!players && !PROFILE_ADDRESSES.has(pathname)) return null;
  const id = search.get("id") ?? search.get("player");
  // Without an id, a profile address is one's own profile.
  if (pathname === "/profile" && !search.get("id")) return null;
  const to = new URLSearchParams();
  for (const key of ["guild", "q", "offset"]) {
    const value = search.get(key);
    if (value) to.set(key, value);
  }
  if (players) {
    const team = search.get("team");
    const status = search.get("status") ?? "";
    if (status === "league-only") to.set("known", "league-only");
    else if (SHOWS[status]) to.set("show", SHOWS[status]);
    if (team && team !== "all") to.set("team", team);
    if (!to.has("show") && !to.has("known") && (!team || team === "all"))
      to.set("show", "players");
    else if (!to.has("show") && team === "none") to.set("show", "players");
    const player = search.get("player");
    if (player) to.set("player", player);
  } else {
    if (search.get("registered") === "1") to.set("show", "registered");
    if (id) to.set("player", id);
  }
  return `/people${to.size ? `?${to}` : ""}`;
}
