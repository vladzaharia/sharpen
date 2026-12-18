import {
  club,
  downloadLabel,
  icon,
  mark,
  products,
  qr,
  sheet,
  target,
  text,
  VIVID,
} from "./graphics";
import {
  apps,
  type Channels,
  type Edition,
  type Link,
  type Product,
} from "./links";
import rally from "./media/rally.jpg?inline";
import stride from "./media/stride.jpg?inline";
import { installAdvice } from "./messages";

const title = "Game day on your phone";
export const follow = { player: "Follow trip", gameday: "Follow team" };
export const rollCall =
  "“In” is a reply. “Here” means someone marked your arrival.";
const roles = {
  player: {
    tasks: ["Set travel times in Trip.", "Check your gear and jersey."],
    picture: stride,
    caption: "iPhone Lock Screen",
  },
  gameday: {
    tasks: ["Check the roster. Ask a sub.", "Mark arrivals in Roll call."],
    picture: rally,
    caption: "Android notification",
  },
};

function masthead(team: string) {
  return `<rect width="1020" height="266" fill="${VIVID.ink}"/>
  <g fill="${VIVID.snow}">
    <g transform="translate(54 40) scale(3.7)">${mark("sharpen", true)}</g>
    ${text("Sharpen", 130, 89, 54, 260, "start", true)}
    ${club(team, 964, 80, 30, 536)}
    ${text(title, 52, 182, 78, 912, "start", true, VIVID.sharpen)}
    ${text("Playing as a captain or alternate? Keep both apps.", 56, 234, 32, 908)}
  </g>`;
}

function codes(links: Link[], top: number, start: number) {
  return links
    .map((link, i) => {
      const { title, detail } = downloadLabel(link);
      const x = links.length === 1 ? 748 : 632 + i * 232;
      const y = top + 143;
      return target(
        start + i,
        x - 110,
        y,
        220,
        261,
        qr(link.url, x - 102, y, 204) +
          text(title, x, y + (detail ? 229 : 240), 29, 220, "middle", true) +
          (detail ? text(detail, x, y + 255, 23, 216, "middle") : ""),
      );
    })
    .join("");
}

function band(product: Product, top: number, links: Link[], start: number) {
  const { name, audience } = products[product];
  const { tasks, picture, caption } = roles[product];
  return `<rect y="${top}" width="1020" height="139" fill="${VIVID[product]}"/>
    ${icon(product, 56, top + 23, 94)}
    ${text(name, 168, top + 75, 68, 305, "start", true)}
    ${text(audience, 170, top + 115, 30, 320)}
    ${text(`Tap ${follow[product]}`, 528, top + 51, 46, 436, "start", true)}
    ${tasks.map((task, i) => text(task, 530, top + 88 + i * 31, 26, 434)).join("")}
    <image x="56" y="${top + 158}" width="435" height="${(435 * 488) / 1040}" preserveAspectRatio="xMidYMid meet" href="${picture}"/>
    ${text(caption, 274, top + 396, 25, 435, "middle")}
    ${codes(links, top, start)}`;
}

function setup(links: Link[]) {
  const advice = installAdvice(links.map((link) => link.label));
  if (advice) return advice;
  const phones = new Set(links.map((link) => link.platform));
  if (phones.has("iPhone"))
    return phones.has("Android")
      ? "Allow Live Activities on iPhone or notifications on Android."
      : "Allow Live Activities on your iPhone Lock Screen.";
  return phones.has("Android")
    ? "Allow notifications on Android."
    : "Scan a code to open the guide for that app.";
}

function footer(links: Link[], edition: Edition) {
  const tester = edition === "internal" || edition === "closed";
  const lines = [
    setup(links),
    rollCall,
    ...(tester
      ? [
          "Email support@sharpen.here with the app, build and phone model. Omit names.",
        ]
      : []),
  ];
  return `<rect y="1104" width="1020" height="216" fill="${VIVID.sharpen}"/>
    ${text("Sign in with Discord and open your game", 54, tester ? 1161 : 1174, 45, 912, "start", true)}
    ${lines.map((line, i) => text(line, 56, (tester ? 1200 : 1220) + i * 35, 25, 908)).join("")}`;
}

export function guide(team: string, channels: Channels, edition: Edition) {
  const links = apps.flatMap((product) => channels[product]);
  const svg = sheet(
    title,
    1020,
    1320,
    "#fff",
    [
      masthead(team),
      band("player", 266, channels.player, 0),
      band("gameday", 685, channels.gameday, channels.player.length),
      footer(links, edition),
    ].join(""),
  );
  return { svg, links };
}
