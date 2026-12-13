import type { TourDescriptor } from "../tours";

export const OFFICE_PAGES = {
  "/sessions": [
    "operations.tsx",
    "apps/sharpening/session-list.tsx",
    "apps/sharpening/office-session.tsx",
    "apps/sharpening/schedule.tsx",
  ],
  "/events/$eventId": ["event-view.tsx"],
  "/hollows": ["equipment.tsx", "apps/sharpening/rings.tsx"],
  "/requests": ["apps/sharpening/requests.tsx"],
  "/settings": [
    "settings/page.tsx",
    "settings/panel.tsx",
    "settings/navigation.tsx",
  ],
  "/teams": ["teams.tsx"],
  "/teams/$teamId": ["team/team.tsx"],
  "/games": ["team/games.tsx"],
  "/games/$gameId": ["team/game.tsx"],
  "/players": ["team/players.tsx"],
  "/league": ["team/league.tsx"],
} as const;

export const OFFICE_TOURS: readonly TourDescriptor[] = [];
