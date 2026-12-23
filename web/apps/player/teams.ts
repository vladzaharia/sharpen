import type { PlayerMe } from "./api";

/** Roster identity may be available before the player has access to team games. */
export function profileTeams(me: PlayerMe): PlayerMe["teams"] {
  const memberships = me.registration.memberships;
  const teams = memberships?.length
    ? memberships.map((team) => {
        const row = me.teams.find((row) => row.id === team.id);
        return {
          ...team,
          logo: null,
          role: null,
          ...row,
          numeral: team.numeral || row?.numeral || me.registration.number,
        };
      })
    : me.teams;
  const listed = new Map(teams.map((team) => [team.id, team]));
  for (const request of me.accessAsks) {
    const team = listed.get(request.teamId);
    listed.set(request.teamId, {
      id: request.teamId,
      name: team?.name ?? request.teamName,
      logo: team?.logo ?? request.logo,
      color: team?.color ?? request.color,
      role: team?.role ?? null,
      numeral: team?.numeral ?? "",
    });
  }
  return [...listed.values()];
}
