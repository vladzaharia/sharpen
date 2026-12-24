type Held = {
  member: {
    rank?: string | null;
    override?: unknown;
    inactive?: boolean;
  };
};

/** A letter is one team's: the write names it. Without a rank, the Discord roles decide again. */
export function rankWrite(teamId: string, personId: string, rank?: string) {
  return rank === undefined
    ? { action: "rank-clear", teamId, personId }
    : { action: "rank-set", teamId, personId, rank };
}

/** The C or A on the person's card, from whichever team it is held on. */
export function letterOf(teams: readonly Held[]): "C" | "A" | undefined {
  // Without an account no rank is in force, but the saved letter is theirs.
  const held = teams
    .filter(({ member }) => !member.inactive)
    .map(({ member }) => member.rank ?? member.override)
    .find((rank) => rank === "captain" || rank === "alternate");
  return held === "captain" ? "C" : held === "alternate" ? "A" : undefined;
}

export const showsUseRoles = (member: {
  override?: unknown;
  fromRoles?: string | null;
}) => !!member.override && !!member.fromRoles;
