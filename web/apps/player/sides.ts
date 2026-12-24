import { useNavigate, useSearch } from "@tanstack/react-router";
import { useLayoutEffect, useState } from "react";
import { MY_PROFILE } from "../../../src/copy";
import { embedded, framed } from "../../client";
import type { Search } from "../../router";
import { playerPaths } from "../../routes";
import { type Sides, sidePart } from "../../shell/area";
import { isPlace, tripsSide } from "../device/preference";
import { PANELS, type PanelName } from "./settings-names";

const profile = sidePart(
  async () => (await import("./profile-sheet")).ProfileSheet,
);
const rink = sidePart(async () => (await import("./rinks")).RinkBeside);
const settings = sidePart(
  async () => (await import("./settings")).SettingsSide,
);
const messages = sidePart(
  async () => (await import("./notices-sheet")).NoticesSide,
);

/** An old address of what now opens beside: the same, over the first page. */
export function useSidePage(to: (search: Search) => Search) {
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as Search;
  // Read once: on the way there the address already changes.
  const [there] = useState(() => to(search));
  const place = isPlace(there.preference)
    ? playerPaths.schedule
    : playerPaths.home;
  useLayoutEffect(() => {
    void navigate({
      to: place,
      search: there,
      state: true,
      replace: true,
    });
  }, [navigate, there, place]);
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

/** Settings and the panels it lists are one part: a step between them keeps the side open. */
const panels = (...names: PanelName[]): Sides =>
  Object.fromEntries(
    names.map((name) => [
      name,
      { title: PANELS[name].title, paint: "steel", Side: settings },
    ]),
  );

/** What opens beside a page of Stride. */
export function strideSides(team: boolean): Sides {
  return {
    profile: {
      title: MY_PROFILE,
      paint: "steel",
      Side: team ? profile : ProfilePlace,
    },
    ...(team && {
      ...panels(
        "settings",
        "sub-requests",
        "reminders",
        "duties",
        "trips",
        "credits",
        "blocked",
      ),
      messages: {
        title: "Notices",
        paint: "snow",
        Side: messages,
      },
    }),
    rink: { title: "Rink guide", paint: "accent", Side: rink },
    // A page framed outside Discord opens no account. Discord's window keeps
    // this side, which holds no sign-in there.
    ...((embedded || !framed) && panels("account")),
  };
}

/** The panels, by what older addresses called them. */
const TABS: Record<string, string> = {
  player: "profile",
  "discord-reminders": "reminders",
  subs: "sub-requests",
  duties: "duties",
  "extra-usage": "credits",
  account: "account",
};
/** Those of one team, which goes along. */
const OF_TEAM = ["duties", "credits"];

/** Where the old settings address leads: the panel, over the first page, or the trip it names. */
export function fromSettings({
  tab,
  preference,
  team,
  trip,
  ...search
}: Search): Search {
  if (isPlace(preference)) return { ...search, preference, trip };
  if (preference || tab === "trips")
    return { ...search, side: tripsSide(preference, trip) };
  const name = (tab && TABS[tab]) || "settings";
  const side = team && OF_TEAM.includes(name) ? `${name}/${team}` : name;
  return { ...search, side };
}
