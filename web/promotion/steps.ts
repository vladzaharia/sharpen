import { equipment } from "./equipment";
import {
  club,
  icon,
  products,
  qr,
  sheet,
  target,
  text,
  VIVID,
} from "./graphics";
import { follow, rollCall } from "./guide";
import {
  type Channels,
  type Device,
  destinations,
  type Link,
  type Product,
  type Selection,
} from "./links";
import { installAdvice } from "./messages";

export type Phone = Exclude<Device, "both">;

// Load only the selected handout and phone, after the operator check.
const screens = {
  sharpen: {
    iPhone: () => import("./media/widgets-iphone.webp?inline"),
    Android: () => import("./media/widgets-android.webp?inline"),
  },
  player: {
    iPhone: () => import("./media/stride-iphone.webp?inline"),
    Android: () => import("./media/stride-android.webp?inline"),
  },
  gameday: {
    iPhone: () => import("./media/rally-iphone.webp?inline"),
    Android: () => import("./media/rally-android.webp?inline"),
  },
};

export async function phoneScreens(app: Selection, phone: Phone) {
  return (await screens[app][phone]()).default;
}

// The captions follow the eight captures in the corresponding phone sheet.
const views = {
  player: {
    game: "a game you’re in",
    tasks: [
      "Check your gear",
      "Get directions",
      "Allow time to park and change",
      "Check your jersey and room",
      "Warm up before puck drop",
      "Check the scheduled end",
      "Log a skate for a saved pair",
      "See when you’ll get home",
    ],
    tip: "Set your travel times in Trip before you leave.",
  },
  gameday: {
    game: "your team’s game",
    tasks: [
      "Need a goalie? Ask a sub",
      "Check who hasn’t replied",
      "Mark arrivals in Roll call",
      "Check the minimum to start",
      "Already confirmed? Tap Team",
      "Review the lineup if available",
      "Confirm attendance if asked",
      "Choose MVP if needed",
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
  { phone, image }: { phone: Phone; image: string },
) {
  const links = channels[app];
  const [link] = links;
  if (!link || links.length !== 1 || (link.platform && link.platform !== phone))
    throw new Error("Choose one phone for the guide.");
  const { game, tasks, tip } = views[app];
  const { name, audience } = products[app];
  const title = `Game day on ${phone}`;
  const open = `Open ${game} and tap ${follow[app]}.`;
  const advice =
    link.label === destinations.testFlight
      ? "Install TestFlight, then tap or scan the code."
      : installAdvice([link.label]) ||
        (phone === "iPhone"
          ? "Allow Live Activities on the Lock Screen."
          : "Expand the notification to see the controls.");
  const svg = sheet(
    `${name} · ${title}`,
    1020,
    1320,
    "#fff",
    `<rect width="1020" height="155" fill="${VIVID[app]}"/>
      ${icon(app, 45, 22, 49)}
      ${text(name, 106, 61, 44, 127, "start", true)}
      ${text(audience, app === "player" ? 249 : 229, 59, 24, 244)}
      ${club(team, 800, 52, 24, 304)}
      ${text(`${follow[app]} on ${phone}`, 42, 132, 65, 758, "start", true)}
      ${equipment(app, 825, 12, 162, 131)}
      <image x="45" y="159" width="930" height="960" href="${image}"/>
      ${tasks.map((task, i) => text(task, 45 + (i % 2) * 480, 191 + 240 * Math.floor(i / 2), 29, 450, "start", true)).join("")}
      <rect y="1136" width="1020" height="184" fill="${VIVID.ink}"/>
      ${target(
        0,
        40,
        1145,
        940,
        165,
        qr(link.url, 827, 1154, 148) +
          text(
            callToAction(name, link),
            44,
            1187,
            43,
            738,
            "start",
            true,
            VIVID[app],
          ),
      )}
      <g fill="${VIVID.snow}">
        ${text(advice, 45, 1225, 25, 738)}
        ${text(open, 45, 1258, 25, 738)}
        ${text(tip, 45, 1291, 25, 738)}
      </g>`,
  );
  return { svg, links };
}
