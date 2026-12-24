type Held = { member: { rank?: string | null; inactive?: boolean } };

/** A letter is one team's: the write names it. Without a rank, the Discord roles decide again. */
export function rankWrite(teamId: string, personId: string, rank?: string) {
  return rank === undefined
    ? { action: "rank-clear", teamId, personId }
    : { action: "rank-set", teamId, personId, rank };
}

/** The C or A on the person's card, from whichever team it is held on. */
export function letterOf(teams: readonly Held[]): "C" | "A" | undefined {
  const held = teams.find(
    ({ member }) =>
      !member.inactive &&
      (member.rank === "captain" || member.rank === "alternate"),
  )?.member.rank;
  return held === "captain" ? "C" : held === "alternate" ? "A" : undefined;
}

export const showsUseRoles = (member: {
  override?: unknown;
  fromRoles?: string | null;
}) => !!member.override && !!member.fromRoles;
