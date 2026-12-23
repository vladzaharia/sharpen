import { useNavigate, useRouterState, useSearch } from "@tanstack/react-router";
import { lazy, useLayoutEffect, useState } from "react";
import { BLOCKED_PEOPLE } from "../../../src/copy";
import type { Search } from "../../router";
import { playerPaths } from "../../routes";
import type { Sides } from "../../shell/area";

// React's own `lazy`: a route component's suspends by `use`, which fails when a side is pushed.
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
export function useSidePage(to: (search: Search, linking?: boolean) => Search) {
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as Search;
  const linking = useRouterState({ select: (s) => s.location.state.linking });
  // Read once: on the way there the address already changes.
  const [there] = useState(() => to(search, linking));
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

/** What opens beside a page of Stride. */
export function strideSides(team: boolean): Sides {
  return {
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
export function fromSettings(
  { tab, preference, team, ...search }: Search,
  linking?: boolean,
): Search {
  const part = tab ? PARTS[tab] : undefined;
  if (preference || tab === "trips")
    return { ...search, preference, side: "settings/trips" };
  const side =
    tab === "extra-usage"
      ? ["credits", team]
      : tab === "account" || linking
        ? ["account"]
        : ["settings", part, part === "duties" ? team : undefined];
  return { ...search, side: side.filter(Boolean).join("/") };
}
