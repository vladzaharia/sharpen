import { equipment } from "./equipment";
import {
  channelName,
  club,
  icon,
  mark,
  products,
  qr,
  sheet,
  target,
  text,
  VIVID,
} from "./graphics";
import { follow } from "./guide";
import type { Channels, Link, Product } from "./links";
import android from "./media/paired-android.webp?inline";
import iphone from "./media/paired-iphone.webp?inline";
import { installAdvice } from "./messages";

const setup = {
  player: [
    "Open a game you’re in. Tap",
    `${follow.player} for your drive and time to change.`,
  ],
  gameday: [
    "Captains and alternates, tap",
    `${follow.gameday} on the same game.`,
  ],
} as const;

const example = [
  [
    "Before you go",
    "Arrive by 6:45 PM. Be dressed by 7:05 PM for warmup.",
    "Check replies and goalie coverage in Team.",
  ],
  [
    "At the rink",
    "“In” is a reply. Mark arrivals in Roll call. Once confirmed,",
    "tap Team for published lines if available.",
  ],
  [
    "After play",
    "Check Wrap-up for attendance or MVP if needed.",
    "Stop following in Rally. Stride still shows your drive home.",
  ],
] as const;

function band(app: Product, x: number) {
  const [first, second] = setup[app];
  return `<rect x="${x}" y="156" width="510" height="147" fill="${VIVID[app]}"/>
    ${icon(app, x + 38, 173, 51)}
    ${text(products[app].name, x + 102, 215, 46, 330, "start", true)}
    ${text(first, x + 38, 254, 24, 440)}
    ${text(second, x + 38, 283, 24, 440)}`;
}

function capture(label: string, image: string, center: number) {
  return (
    text(label, center, 340, 24, 440, "middle", false, VIVID.snow) +
    `<image x="${center - 226}" y="356" width="452" height="350" preserveAspectRatio="xMidYMid meet" href="${image}"/>`
  );
}

function actionLink(app: Product, link: Link) {
  const name = products[app].name;
  if (link.platform)
    return {
      ...link,
      label: `${name} · ${link.platform}`,
      channel: channelName(link.label),
    };
  const url = new URL(link.url);
  url.hash = app === "player" ? "follow-trip" : "follow-team";
  return { ...link, label: `${name} guide`, url: url.href };
}

function codes(app: Product, links: Link[], first: number, x: number) {
  return links
    .map(({ label, channel, url }, i) => {
      const center = x + (links.length === 1 ? 255 : 144 + i * 222);
      return target(
        first + i,
        center - 108,
        1048,
        216,
        244,
        qr(url, center - 88, 1048, 176) +
          text(label, center, 1256, 23, 214, "middle", false, VIVID[app]) +
          (channel
            ? text(channel, center, 1283, 21, 208, "middle", false, VIVID.snow)
            : ""),
      );
    })
    .join("");
}

/** Both captures show the same game. Only the download links vary by market and phone. */
export function pairedGuide(team: string, channels: Channels) {
  const player = channels.player.map((link) => actionLink("player", link));
  const gameday = channels.gameday.map((link) => actionLink("gameday", link));
  const links = [...player, ...gameday];
  const advice = installAdvice(
    [...channels.player, ...channels.gameday].map((link) => link.label),
  );
  const title = products.sharpen.title;
  const svg = sheet(
    title,
    1020,
    1320,
    "#fff",
    `
    <rect width="1020" height="156" fill="${VIVID.sharpen}"/>
    <g transform="translate(39 24) scale(2.85)">${mark("sharpen", false)}</g>
    ${text(products.sharpen.name, 97, 62, 44, 240, "start", true)}
    ${club(team, 805, 54, 22, 455)}
    ${text(title, 37, 131, 66, 780, "start", true)}
    ${equipment("sharpen", 824, 13, 163, 128)}
    ${band("player", 0)}
    ${band("gameday", 510)}
    <rect y="303" width="1020" height="423" fill="${VIVID.ink}"/>
    ${capture("iPhone · Lock Screen", iphone, 262)}
    ${capture("Android · Notifications", android, 758)}
    ${text("Example game · Puck drop at 7:15 PM", 38, 781, 42, 935, "start", true)}
    ${example
      .map(([label, line, next], i) => {
        const y = 825 + i * 62;
        return (
          text(label, 39, y, 28, 215, "start", true) +
          text(line, 254, y, 23, 728) +
          text(next, 254, y + 27, 23, 728)
        );
      })
      .join("")}
    <rect y="997" width="1020" height="323" fill="${VIVID.ink}"/>
    ${text(advice || "Sign in with Discord and open the same game in both apps.", 510, 1031, 21, 940, "middle", false, VIVID.snow)}
    ${codes("player", player, 0, 0)}
    ${codes("gameday", gameday, player.length, 510)}
  `,
  );
  return { svg, links };
}
