import { useNavigate, useSearch } from "@tanstack/react-router";
import { lazy, useLayoutEffect, useState } from "react";
import { BLOCKED_PEOPLE, MY_PROFILE } from "../../../src/copy";
import type { Search } from "../../router";
import { playerPaths } from "../../routes";
import type { Sides } from "../../shell/area";

// React's own `lazy`: a route component's suspends by `use`, which fails when a side is pushed.
const profile = lazy(async () => ({
  default: (await import("./profile-sheet")).ProfileSheet,
}));
const settings = lazy(async () => ({
  default: (await import("./settings")).SettingsSide,
}));
const blocked = lazy(async () => ({
  default: (await import("./blocked")).BlockedSide,
}));
const messages = lazy(async () => ({
  default: (await import("./notices-sheet")).NoticesSide,
}));

/** An old address of what now opens beside: the same, over the first page. */
export function useSidePage(to: (search: Search) => Search) {
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as Search;
  // Read once: on the way there the address already changes.
  const [there] = useState(() => to(search));
  useLayoutEffect(() => {
    void navigate({
      to: playerPaths.home,
      search: there,
      state: true,
      replace: true,
    });
  }, [navigate, there]);
  return null;
}

/** Without the team module My profile is a page, so a side that asks for it goes there. */
function ProfilePlace() {
  const navigate = useNavigate();
  useLayoutEffect(() => {
    void navigate({
      to: playerPaths.profile,
      search: (search: Search) => ({ ...search, side: undefined }),
      replace: true,
    });
  }, [navigate]);
  return null;
}

/** What opens beside a page of Stride. */
export function strideSides(team: boolean): Sides {
  return {
    profile: {
      title: MY_PROFILE,
      paint: "steel",
      Side: team ? profile : ProfilePlace,
    },
    ...(team && {
      settings: { title: "Settings", paint: "steel", Side: settings },
      credits: { title: "Credits", paint: "steel", Side: settings },
      blocked: {
        title: BLOCKED_PEOPLE,
        paint: "steel",
        Side: blocked,
      },
      messages: {
        title: "Notices",
        paint: "snow",
        Side: messages,
      },
    }),
    account: { title: "Sign-in and account", paint: "steel", Side: settings },
  };
}

/** Parts of the settings, by what older addresses called them. */
const PARTS: Record<string, string> = {
  player: "positions",
  "discord-reminders": "reminders",
  subs: "subs",
  duties: "duties",
};

/** Where the old settings address leads: the side, over the first page. The phone's own pages of
 * trips and alarms keep their `preference` field. */
export function fromSettings({
  tab,
  preference,
  team,
  ...search
}: Search): Search {
  const part = tab ? PARTS[tab] : undefined;
  if (preference || tab === "trips")
    return { ...search, preference, side: "settings/trips" };
  const side =
    tab === "extra-usage"
      ? ["credits", team]
      : tab === "account"
        ? ["account"]
        : [
            "settings",
            // A named team is who the duties are for, so it travels with the first part.
            part ?? (team ? "subs" : undefined),
            !part || part === "duties" ? team : undefined,
          ];
  return { ...search, side: side.filter(Boolean).join("/") };
}
