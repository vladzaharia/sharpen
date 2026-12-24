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
  SLOPE,
  VIVID,
} from "./graphics";
import { follow } from "./guide";
import type { Channels, Link, Product } from "./links";
import { installAdvice } from "./messages";
import { fitSize, paragraph, write } from "./type";

const title = "Playing and captaining?";
const tasks = {
  player: ["for your drive, your room", "and the time to change."],
  gameday: ["for replies, your goalie", "and who is here."],
};
const example = [
  [
    "Before you go",
    "Arrive by 9:00, dressed by 9:20.",
    "Check replies and your goalie.",
  ],
  [
    "At the rink",
    "Rink details show your room.",
    "Mark who’s here, then tap Team.",
  ],
  [
    "After play",
    "Follow your drive home.",
    "Confirm who played. Pick the MVP.",
  ],
] as const;

const TOP = 256;
const BOTTOM = 700;

function column(app: Product, x: number) {
  const y = TOP - Math.round(SLOPE * (x - 54));
  return `${climb(`${mark(app, x, TOP + 24, 58, false)}${write(products[app].name, x + 74, TOP + 79, 80, VIVID.ink)}`)}
    ${write(`Tap ${follow[app]}`, x, y + 152, 47, VIVID.ink, { width: 76 })}
    ${paragraph(tasks[app], x, y + 190, 26, VIVID.ink)}
    ${glance(x, y + 238, 400, 152, { ...now[app], next: "" })}`;
}

function actionLink(app: Product, link: Link): Link {
  const { name } = products[app];
  if (link.platform) return { ...link, label: name, channel: link.label };
  const url = new URL(link.url);
  url.hash = app === "player" ? "follow-trip" : "follow-team";
  return { label: name, channel: undefined, url: url.href };
}

/** One game in both apps. Only the download links vary by market and phone. */
export function pairedGuide(
  team: string,
  channels: Channels,
  paper: Paper = "letter",
) {
  const player = channels.player.map((link) => actionLink("player", link));
  const gameday = channels.gameday.map((link) => actionLink("gameday", link));
  const links = [...player, ...gameday];
  const advice =
    installAdvice(
      [...channels.player, ...channels.gameday].map((link) => link.label),
    ) || "Sign in with Discord and open the same game in both apps.";
  const place = (count: number, right: number, first: number, of: Link[]) =>
    codes(of, {
      right,
      top: 1062,
      side: count > 1 ? 180 : 184,
      gap: 40,
      size: 25,
      ink: VIVID.white,
      first,
    });
  const right = (left: number, count: number) =>
    left + count * (count > 1 ? 180 : 184) + (count - 1) * 40;
  const svg = page(
    title,
    `${masthead(title, team, false)}
    ${band(TOP, BOTTOM, VIVID.gameday)}
    ${climb(`<path fill="${VIVID.player}" d="M-60 ${TOP}H548L482 ${BOTTOM}H-60Z"/><path fill="#fff" d="M548 ${TOP - 2}h12L494 ${BOTTOM + 2}h-12Z"/>`)}
    ${column("player", 54)}
    ${column("gameday", 566)}
    ${climb(write("One game, puck drop 9:30", 54, 764, 56, VIVID.ink))}
    ${example
      .map(([when, play, lead], i) => {
        const y = 812 + i * 43;
        return `${i ? `<path d="M54 ${y - 30}H966" stroke="${VIVID.ink}" stroke-width="2"/>` : ""}${write(when, 54, y, 29, VIVID.ink, { face: "name" })}${write(play, 276, y, 21, VIVID.ink, { face: "body" })}${write(lead, 612, y, 21, VIVID.ink, { face: "body" })}`;
      })
      .join("")}
    ${band(1004, 1700, VIVID.ink)}
    ${climb(write(advice, 54, 1046, fitSize(advice, 912, 25, { face: "body" }), VIVID.white, { face: "body" }))}
    ${place(player.length, right(54, player.length), 0, player)}
    ${place(gameday.length, right(566, gameday.length), player.length, gameday)}`,
    paper,
  );
  return { svg, links };
}
