// The independent grants on a staff listing and the same viewer's live profile.
export const administrator = {
  administrator: true,
  manager: true,
  operator: true,
  scheduler: true,
};

export function staffProfile(route, enabledModules, grants = administrator) {
  const query = new URL(route.request().url()).searchParams;
  const guildId = query.get("guild");
  return route.fulfill({
    json: {
      guildId,
      csrf: "fixture-csrf",
      enabledModules,
      settings: grants.operator || grants.manager,
      ...grants,
      gameday: false,
      player: true,
      teams: [],
      hollows: [],
      profile: {
        // The account asked for; the server always answers a person with it.
        discord_id: query.get("id") || "100000000000000010",
        discord_name: "Bombay",
        name: "Bombay",
        person: {
          id: null,
          name: "",
          number: "",
          team_id: null,
          team_override: "",
        },
        registered_at: null,
        avatar: null,
        codes: [],
        reservations: [],
        history: [],
        used_hollows: [],
      },
    },
  });
}
