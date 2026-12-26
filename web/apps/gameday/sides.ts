import { SUBS } from "../../../src/copy";
import { type Sides, sidePart } from "../../shell/area";
import { PANELS, type PanelName } from "../player/settings-names";

const rink = sidePart(async () => (await import("./rinks")).RinkBeside);
const settings = sidePart(
  async () => (await import("./settings")).SettingsSide,
);

const subs = sidePart(async () => (await import("./team-sides")).SubsSide);
const findSub = sidePart(
  async () => (await import("./team-sides")).FindSubSide,
);
const player = sidePart(async () => (await import("./team-sides")).PlayerSide);

/** Settings and the panels it lists. The account keeps its page: a sign-in is linked from that
 * address alone. */
const LISTED = [
  "settings",
  "sub-requests",
  "reminders",
  "trips",
  "credits",
  "blocked",
] as const satisfies PanelName[];

/** What opens beside a page of Rally. */
export const rallySides: Sides = {
  rink: { title: "Rink guide", paint: "accent", Side: rink },
  subs: { title: SUBS, paint: "steel", Side: subs },
  "find-sub": { title: "Find sub", paint: "trouble", Side: findSub },
  player: {
    title: "Player",
    paint: "steel",
    Side: player,
    with: "/apps/gameday/team/players",
  },
  ...Object.fromEntries(
    LISTED.map((name) => [
      name,
      { title: PANELS[name].title, paint: "steel", Side: settings },
    ]),
  ),
};
