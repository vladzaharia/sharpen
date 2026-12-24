import { useNavigate, useSearch } from "@tanstack/react-router";
import { useLayoutEffect, useState } from "react";
import { BLOCKED_PEOPLE, MY_PROFILE } from "../../../src/copy";
import { embedded, framed } from "../../client";
import type { Search } from "../../router";
import { playerPaths } from "../../routes";
import { type Sides, sidePart } from "../../shell/area";
import { isPlace, tripsSide } from "../device/preference";

const profile = sidePart(
  async () => (await import("./profile-sheet")).ProfileSheet,
);
const rink = sidePart(async () => (await import("./rinks")).RinkBeside);
const settings = sidePart(
  async () => (await import("./settings")).SettingsSide,
);
const blocked = sidePart(async () => (await import("./blocked")).BlockedSide);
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

/** What opens beside a page of Stride. */
export function strideSides(team: boolean): Sides {
  return {
    profile: {
      title: MY_PROFILE,
      paint: "steel",
      Side: team ? profile : ProfilePlace,
    },
    ...(team && {
      settings: {
        title: "Settings",
        paint: "steel",
        Side: settings,
        apart: ["trips"],
      },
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
    rink: { title: "Rink guide", paint: "accent", Side: rink },
    // A page framed outside Discord opens no account. Discord's window keeps
    // this side, which holds no sign-in there.
    ...((embedded || !framed) && {
      account: {
        title: "Sign-in and account",
        paint: "steel",
        Side: settings,
      },
    }),
  };
}

/** Parts of the settings, by what older addresses called them. */
const PARTS: Record<string, string> = {
  player: "positions",
  "discord-reminders": "reminders",
  subs: "subs",
  duties: "duties",
};

/** Where the old settings address leads: the side, over the first page, or the trip it names. */
export function fromSettings({
  tab,
  preference,
  team,
  trip,
  ...search
}: Search): Search {
  if (isPlace(preference)) return { ...search, preference, trip };
  const part = tab ? PARTS[tab] : undefined;
  if (preference || tab === "trips")
    return { ...search, side: tripsSide(preference, trip) };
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
