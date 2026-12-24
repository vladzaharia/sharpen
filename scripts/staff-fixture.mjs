// The independent grants on a staff listing and the same viewer's live profile.
export const administrator = {
  administrator: true,
  manager: true,
  operator: true,
  scheduler: true,
};

export function staffProfile(route, enabledModules, grants = administrator) {
  const guildId = new URL(route.request().url()).searchParams.get("guild");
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
        discord_id: "100000000000000010",
        discord_name: "Bombay",
        person: null,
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
