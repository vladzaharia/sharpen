import { lazyRouteComponent } from "@tanstack/react-router";
import { MY_PROFILE } from "../../../src/copy";
import type { Search } from "../../router";
import type { Sides } from "../../shell/area";

const profile = lazyRouteComponent(
  () => import("./profile-sheet"),
  "ProfileSheet",
);
const settings = lazyRouteComponent(() => import("./settings"), "SettingsSide");

/** What opens beside a page of Stride. */
export function strideSides(team: boolean): Sides {
  return {
    profile: { title: MY_PROFILE, paint: "steel", Side: profile },
    ...(team && {
      settings: { title: "Settings", paint: "steel", Side: settings },
      credits: { title: "Credits", paint: "steel", Side: settings },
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
