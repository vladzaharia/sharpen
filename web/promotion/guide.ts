import { glance, now } from "./glance";
import {
  band,
  climb,
  codes,
  mark,
  masthead,
  type Paper,
  page,
  products,
  VIVID,
} from "./graphics";
import {
  apps,
  type Channels,
  type Edition,
  type Link,
  type Product,
} from "./links";
import { installAdvice } from "./messages";
import { fitSize, measure, paragraph, write } from "./type";

const title = "Game day on your phone";
export const follow = { player: "Follow trip", gameday: "Follow team" };
export const rollCall =
  "“In” is a reply. “Here” means someone marked your arrival.";
const tasks = {
  player: ["Set travel times in Trip.", "Check your gear and jersey."],
  gameday: ["Check the roster. Ask a sub.", "Mark arrivals in Roll call."],
};

function part(product: Product, top: number, links: Link[], first: number) {
  const { name, audience } = products[product];
  const one = links.length === 1;
  const after = 140 + measure(name, 88) + 20;
  return `${band(top, top + 424, VIVID[product])}
    ${climb(`${mark(product, 54, top + 26, 66, false)}${write(name, 138, top + 88, 88, VIVID.ink)}${write(audience, after, top + 88, 31, VIVID.ink, { face: "name" })}`)}
    ${write(`Tap ${follow[product]}`, 54, top + 152, 54, VIVID.ink, { width: 76 })}
    ${paragraph(tasks[product], 54, top + 191, 27, VIVID.ink, 1.32)}
    ${glance(54, top + 240, 390, 138, { ...now[product], next: "" })}
    ${codes(links, {
      right: 966,
      top: top + (one ? 34 : 54),
      side: one ? 248 : 210,
      size: 30,
      ink: VIVID.ink,
      first,
    })}`;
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

export function guide(
  team: string,
  channels: Channels,
  edition: Edition,
  paper: Paper = "letter",
) {
  const links = apps.flatMap((product) => channels[product]);
  const tester = edition === "internal" || edition === "closed";
  const next = "Sign in with Discord and open your game";
  const lines = [
    setup(links),
    rollCall,
    ...(tester
      ? [
          "Email support@sharpen.here with the app, build and phone model. Omit names.",
        ]
      : []),
  ];
  const svg = page(
    title,
    `${masthead(title, team, true)}
    ${part("player", 256, channels.player, 0)}
    ${part("gameday", 692, channels.gameday, channels.player.length)}
    ${climb(write(next, 54, 1184, fitSize(next, 912, 70), VIVID.ink))}
    ${paragraph(lines, 54, tester ? 1226 : 1234, 23, VIVID.ink, 1.38)}`,
    paper,
  );
  return { svg, links };
}
