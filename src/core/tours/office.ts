import type { TourDescriptor, TourStep } from "../tours";

export const OFFICE_PAGES = {
  "/sessions": [
    "operations.tsx",
    "apps/sharpening/session-list.tsx",
    "apps/sharpening/office-session.tsx",
    "apps/sharpening/schedule.tsx",
  ],
  "/events/$eventId": ["event-view.tsx"],
  "/hollows": [
    "apps/sharpening/rings-page.tsx",
    "apps/sharpening/ring-panes.tsx",
  ],
  "/requests": ["apps/sharpening/requests-page.tsx"],
  "/settings": [
    "apps/office/settings.tsx",
    "apps/office/settings-index.tsx",
    "apps/office/module-switch.tsx",
  ],
  "/settings/$section": [
    "apps/office/settings-section.tsx",
    "apps/office/settings-sections/links.tsx",
    "apps/office/form.tsx",
  ],
  "/teams": [
    "apps/office/teams.tsx",
    "apps/office/team-form.tsx",
    "apps/office/team-members.tsx",
  ],
  "/teams/$teamId": ["apps/office/team.tsx", "apps/office/team-members.tsx"],
  "/games": [
    "apps/office/games.tsx",
    "apps/office/games-filters.tsx",
    "apps/office/games-table.tsx",
  ],
  "/games/$gameId": ["apps/office/game-panel.tsx", "apps/office/game-face.tsx"],
  "/people": [
    "apps/office/people.tsx",
    "apps/office/people-filters.tsx",
    "apps/office/person.tsx",
  ],
  "/league": ["apps/office/league.tsx"],
} as const;

// Organizers without equipment access start directly in the form. Only a
// person who also sees the session list needs to open a dialog first.
function scheduleFields(): TourStep[] {
  const field = (key: string, title: string, body: string): TourStep => ({
    route: "/sessions",
    anchor: `office-schedule-${key}`,
    kind: "point",
    title,
    body,
  });
  return [
    field("date", "Session date", "Use the club’s local time."),
    field("slots", "Booking limit", "Set the total slots for this session."),
    field("post", "Booking notice", "Zero announces it on the same day."),
    field("channel", "Post channel", "Keep the default or choose another."),
  ];
}

export const OFFICE_TOURS: readonly TourDescriptor[] = [
  {
    id: "officeTeam",
    label: "Set up a team",
    module: "team",
    ranks: ["manager"],
    version: 1,
    where: "/teams",
    steps: [
      {
        route: "/teams",
        anchor: "office-team-roles",
        kind: "point",
        title: "Team members",
        body: "A linked Discord role adds team members.",
      },
      {
        route: "/teams",
        anchor: "office-team-ranks",
        kind: "point",
        title: "Team leaders",
        body: "Captain and alternate roles apply only to members’ own teams.",
      },
      {
        route: "/teams",
        anchor: "teams-add",
        kind: "do",
        title: "First team",
        body: "Open a new team draft.",
      },
      {
        route: "/teams",
        anchor: "office-team-name",
        kind: "point",
        within: "pane",
        title: "Team name",
        body: "Use a name players recognize.",
      },
      {
        route: "/teams",
        anchor: "office-team-color",
        kind: "point",
        within: "pane",
        title: "Team color",
        body: "This identifies the team in games.",
      },
    ],
  },
  {
    id: "officeGames",
    label: "Check the schedule",
    module: "team",
    ranks: ["manager"],
    version: 1,
    where: "/games",
    steps: [
      {
        route: "/games",
        anchor: "office-no-team",
        kind: "point",
        title: "First team",
        body: "Add a team before scheduling its first game.",
      },
      {
        route: "/games",
        anchor: "games-add",
        kind: "point",
        title: "First game",
        body: "Start with the opponent and local time.",
      },
      {
        route: "/games",
        anchor: "office-game-dates",
        kind: "point",
        title: "Game dates",
        body: "Both views keep your filters.",
      },
      {
        route: "/games",
        anchor: "office-next-game",
        kind: "do",
        title: "Next game",
        body: "Open this game to check its time.",
      },
      {
        route: "/games/$gameId",
        anchor: "office-game-facts",
        kind: "point",
        title: "Game time",
        body: "Check local time before making changes.",
      },
    ],
  },
  {
    id: "officeSessions",
    label: "Schedule sharpening",
    module: "sharpening",
    ranks: ["scheduler"],
    version: 1,
    where: "/sessions",
    steps: [
      {
        route: "/sessions",
        anchor: "sessions-schedule",
        kind: "do",
        title: "New session",
        body: "Open a draft to review booking options.",
      },
      ...scheduleFields(),
    ],
  },
  {
    id: "officeRing",
    label: "Check ring life",
    module: "sharpening",
    ranks: ["sharpener"],
    version: 1,
    where: "/hollows",
    steps: [
      {
        route: "/hollows",
        anchor: "office-ring-cycles",
        kind: "point",
        title: "Ring life",
        body: "Estimates use passes per blade.",
      },
      {
        route: "/hollows",
        anchor: "hollows-availability",
        kind: "do",
        title: "Available hollows",
        body: "Review which hollows players can reserve.",
      },
      {
        route: "/hollows",
        anchor: "office-common-hollows",
        kind: "point",
        within: "dialog",
        title: "Ring selection",
        body: "Select only hollows you can sharpen.",
      },
    ],
  },
  {
    id: "officeAccess",
    label: "Check server access",
    module: "server",
    ranks: ["administrator"],
    version: 1,
    where: "/settings",
    steps: [
      {
        route: "/settings",
        anchor: "settings-modules",
        kind: "point",
        title: "Server modules",
        body: "Each switch affects the entire server.",
      },
      {
        route: "/settings",
        anchor: "office-server-roles",
        kind: "point",
        title: "Staff access",
        body: "Check which Discord roles grant access.",
      },
      {
        route: "/settings",
        anchor: "office-server-channels",
        kind: "point",
        title: "Posting access",
        body: "Check that Sharpen can post here.",
      },
    ],
  },
  {
    id: "officeIce",
    label: "Post ice times",
    module: "stick-puck",
    ranks: ["administrator"],
    version: 1,
    where: "/settings",
    steps: [
      {
        route: "/settings",
        anchor: "office-ice-rinks",
        kind: "do",
        title: "Local ice",
        body: "Open your area to check the rinks.",
      },
      {
        route: "/settings",
        anchor: "office-ice-posts",
        kind: "do",
        title: "Weekly posts",
        body: "Review posts for the rinks you follow.",
      },
      {
        route: "/settings/$section",
        anchor: "office-choose-area",
        kind: "do",
        title: "Choose an area",
        body: "Weekly posts need an area and rinks.",
      },
      {
        route: "/settings/$section",
        anchor: "office-ice-area",
        kind: "point",
        title: "New area",
        body: "Rinks and groups reset.",
      },
      {
        route: "/settings/$section",
        anchor: "office-ice-follow",
        kind: "point",
        title: "Rink selection",
        body: "Only selected rinks appear in weekly posts.",
      },
      {
        route: "/settings/$section",
        anchor: "office-week-link",
        kind: "do",
        title: "Weekly posts",
        body: "Open the schedule to review both destinations.",
      },
      {
        route: "/settings/$section",
        anchor: "office-ice-schedule",
        kind: "point",
        title: "Post time",
        body: "Both posts use server time.",
      },
      {
        route: "/settings/$section",
        anchor: "office-ice-destinations",
        kind: "point",
        title: "Destinations",
        body: "Both posts can share one channel.",
      },
    ],
  },
];
