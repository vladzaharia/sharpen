import { equipment } from "./equipment";
import { club, icon, products, qr, sheet, text, VIVID } from "./graphics";
import {
  type Channels,
  type Device,
  destinations,
  type Link,
  type Product,
} from "./links";
import { installAdvice } from "./messages";

export type Phone = Exclude<Device, "both">;

// Each set contains the same eight moments in rink time, in reading order.
// Load only the selected audience and phone, after the operator check.
const screens = {
  player: {
    iPhone: () => import("./media/stride-iphone.webp?inline"),
    Android: () => import("./media/stride-android.webp?inline"),
  },
  gameday: {
    iPhone: () => import("./media/rally-iphone.webp?inline"),
    Android: () => import("./media/rally-android.webp?inline"),
  },
};

export async function phoneScreens(app: Product, phone: Phone) {
  return (await screens[app][phone]()).default;
}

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
  const player = app === "player";
  const tasks = [
    player ? "Check your gear" : "Check goalie coverage",
    "Get directions",
    "Allow time to change",
    player ? "Check your jersey" : "Mark arrivals",
    player ? "Warm up" : "Check the headcount",
    player ? "Check the finish time" : "Review the team",
    player ? "Log a skate for a saved pair" : "Enter the score",
    "See when you’ll get home",
  ];
  const { name, audience } = products[app];
  const title = `Game day on ${phone}`;
  const open = player
    ? `In ${name}, open a game you’re in and tap Follow trip.`
    : `In ${name}, open your next game and tap Follow trip.`;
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
      ${text(name, 105, 59, 40, 127, "start", true)}
      ${text(audience, player ? 240 : 222, 57, 22, 236)}
      ${club(team, 805, 48, 22, 311)}
      ${text(title, 42, 129, 68, 758, "start", true)}
      ${equipment(app, 825, 12, 162, 131)}
      <image x="45" y="159" width="930" height="960" href="${image}"/>
      ${tasks.map((task, i) => text(task, 45 + (i % 2) * 480, 191 + 240 * Math.floor(i / 2), 29, 450, "start", true)).join("")}
      <rect y="1136" width="1020" height="184" fill="${VIVID.ink}"/>
      <g fill="${VIVID[app]}">${text(callToAction(name, link), 45, 1199, 46, 712, "start", true)}</g>
      <g fill="${VIVID.snow}">
        ${text(advice, 45, 1243, 26, 728)}
        ${text(open, 45, 1280, 26, 728)}
      </g>
      <g data-link-index="0" data-link-box="827 1154 148 148">
        ${qr(link.url, 827, 1154, 148)}
      </g>`,
  );
  return { svg, links };
}
