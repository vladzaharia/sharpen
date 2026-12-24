import { type Glance, glance } from "./glance";
import {
  band,
  beside,
  clean,
  climb,
  mark,
  type Paper,
  page,
  products,
  qr,
  target,
  VIVID,
} from "./graphics";
import { follow, rollCall } from "./guide";
import {
  type Channels,
  type Device,
  destinations,
  type Link,
  type Product,
} from "./links";
import { installAdvice } from "./messages";
import { fitSize, measure, paragraph, write } from "./type";

export type Phone = Exclude<Device, "both">;

type View = readonly [task: string, glance: Omit<Glance, "paint">];
const views: Record<
  Product,
  { game: string; tasks: readonly View[]; tip: string }
> = {
  player: {
    game: "a game you’re in",
    tasks: [
      [
        "Check your gear",
        {
          lede: "Pack",
          word: "8:15",
          facts: [
            ["jersey", "Dark"],
            ["beer", "Your beer"],
          ],
        },
      ],
      [
        "Get directions",
        {
          lede: "Leave",
          word: "8:30",
          facts: [
            ["pin", "Iceplex"],
            ["car", "25 min"],
          ],
        },
      ],
      [
        "Allow time to park and change",
        { lede: "Arrive", word: "9:00", facts: [["parking", "East lot"]] },
      ],
      [
        "Check your jersey and room",
        { lede: "Rink 2", word: "Room 3", facts: [["jersey", "Dark"]] },
      ],
      [
        "Warm up before puck drop",
        { lede: "Dressed", word: "9:20", facts: [["clock", "9:30 PM"]] },
      ],
      ["Check the scheduled end", { lede: "Ends", word: "10:45" }],
      [
        "Log a skate for a saved pair",
        { lede: "Skates since the last cut", word: "5 of 6" },
      ],
      [
        "See when you’ll get home",
        { lede: "Home", word: "11:15", facts: [["car", "25 min"]] },
      ],
    ],
    tip: "Set your travel times in Trip before you leave.",
  },
  gameday: {
    game: "your team’s game",
    tasks: [
      [
        "Need a goalie? Ask a sub",
        {
          lede: "Goalie out",
          word: "Ask 2",
          facts: [["clock", "Until 9:00"]],
          lit: true,
        },
      ],
      ["Check who hasn’t replied", { lede: "To reply", word: "1 player" }],
      ["Mark arrivals in Roll call", { lede: "Here", word: "4 of 12" }],
      [
        "Check the minimum to start",
        { lede: "To start", word: "1 short", lit: true },
      ],
      ["Already confirmed? Tap Team", { lede: "Here", word: "12 of 12" }],
      ["Review the lineup if available", { lede: "Line 2", word: "8 9 17" }],
      ["Confirm attendance if asked", { lede: "Played", word: "12 of 12" }],
      ["Choose MVP if needed", { lede: "MVP", word: "Number 19" }],
    ],
    tip: rollCall,
  },
};

function callToAction(name: string, link: Link) {
  switch (link.label) {
    case destinations.testFlight:
      return `Try ${name} in TestFlight`;
    case destinations.appStore:
      return `Get ${name} on the App Store`;
    case destinations.googlePlay:
      return `Get ${name} on Google Play`;
    case destinations.android:
      return `Download ${name} for Android`;
    case destinations.internal:
    case destinations.closed:
      return `Join the ${link.label}`;
    default:
      return `Open the ${name} guide`;
  }
}

export function steps(
  app: Product,
  team: string,
  channels: Channels,
  { phone, paper = "letter" }: { phone: Phone; paper?: Paper },
) {
  const links = channels[app];
  const [link] = links;
  if (!link || links.length !== 1 || (link.platform && link.platform !== phone))
    throw new Error("Choose one phone for the guide.");
  const { game, tasks, tip } = views[app];
  const { name, audience } = products[app];
  const paint = VIVID[app];
  const heading = `${follow[app]} on ${phone}`;
  const call = callToAction(name, link);
  const advice =
    link.label === destinations.testFlight
      ? "Install TestFlight, then tap or scan the code."
      : installAdvice([link.label]) ||
        (phone === "iPhone"
          ? "Allow Live Activities on the Lock Screen."
          : "Expand the notification to see the controls.");
  const lines = [advice, `Open ${game} and tap ${follow[app]}.`, tip];
  const after = 120 + measure(name, 54, { width: 76 }) + 12;
  const svg = page(
    `${name} · Game day on ${phone}`,
    `${band(-400, 232, paint)}
    ${climb(`${mark(app, 54, 43, 52, false)}
    ${write(name, 120, 88, 54, VIVID.ink, { width: 76 })}
    ${beside(clean(team) || audience, after, 88, VIVID.ink, 680 - after)}
    ${write(heading, 54, 215, fitSize(heading, 912, 128), VIVID.ink)}`)}
    ${tasks
      .map(([task, view], i) => {
        const x = 54 + (i % 2) * 466;
        const y = 268 + Math.floor(i / 2) * 212 - (i % 2 ? 12 : 0);
        return `${write(task, x, y, fitSize(task, 446, 31, { face: "name" }), VIVID.ink, { face: "name" })}${glance(x, y + 14, 446, 150, { paint, ...view })}`;
      })
      .join("")}
    ${band(1152, 1800, VIVID.ink)}
    ${target(
      0,
      54,
      1106,
      912,
      180,
      `${climb(write(call, 54, 1210, fitSize(call, 690, 62), paint))}${qr(link.url, 786, 1106, 180)}`,
    )}
    ${paragraph(lines, 54, 1233, 22.5, VIVID.white, 1.36)}`,
    paper,
  );
  return { svg, links };
}
