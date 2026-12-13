export const photos = {
  player: [
    [
      "Next game",
      "player-next-game-phone",
      null,
      "Kim’s 9:30 PM game, center assignment, Running late button and announcement in Stride.",
    ],
    [
      "Calendar",
      "player-calendar-phone",
      null,
      "The week’s game, gathering, sharpening slot and public ice.",
    ],
    [
      "Profile",
      "player-profile-phone",
      null,
      "The player’s name, jersey and team details in Stride.",
    ],
  ],
  ice: [
    [
      "Drop-In",
      "player-ice-phone",
      null,
      "Kirkland Rink 2 offers four skater spots and a choice of Skater or Goalie.",
    ],
  ],
  gameday: [
    [
      "Lineup",
      "captain-draft-phone",
      "captain-lineup-desktop",
      "Rally’s lineup draft with Hone and Traditional choices.",
    ],
    [
      "Roll call",
      "captain-roll-call-phone",
      "captain-roll-call-desktop",
      "The captain marks arrivals at the rink.",
    ],
    [
      "Wrap-up",
      "captain-wrap-up-phone",
      "captain-wrap-up-desktop",
      "Enter a result after the game.",
    ],
  ],
  sharpening: [
    [
      "Roster",
      "admin-scan-phone",
      null,
      "The session roster in Grind with a Walk-in and a Scan label action.",
    ],
    [
      "Hollow",
      "admin-scan-result-phone",
      null,
      "Kim requested 1/2 inch. The sharpener records 5/8 inch and 13 passes per blade.",
    ],
    [
      "Confirm",
      "admin-scan-confirm-phone",
      null,
      "The extra confirmation shows 26 ring cycles for 13 passes on each blade.",
    ],
  ],
  dashboard: [
    [
      "Server overview",
      "admin-overview-phone",
      "admin-overview-desktop",
      "Registered profiles, completed sharpenings, failed updates and outstanding requests in Front Office.",
    ],
    [
      "Sync history",
      "admin-sync-phone",
      "admin-sync-desktop",
      "The Barn Owls’ latest schedule update failed. Earlier attempts succeeded.",
    ],
    [
      "Settings",
      "admin-settings-phone",
      "admin-settings-desktop",
      "Switches for Teams, Sharpening and Ice times above the club’s Discord settings.",
    ],
  ],
} as const;
export const image = (name: string) => `/docs/img/${name}.webp`;
