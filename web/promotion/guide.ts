import {
  APP_MARK_ACCENTS,
  APP_NAMES,
  APP_THEME,
} from "../../src/core/app-names";
import { header, mark, qr, text } from "./graphics";
import {
  apps,
  type Channels,
  destinations,
  type Link,
  type Product,
} from "./links";
import rally from "./media/rally.jpg?inline";
import stride from "./media/stride.jpg?inline";

const roles = {
  player: {
    audience: "Players",
    tasks: [
      "Set your travel and changing times in Trip.",
      "Check Pack my bag before you leave.",
      "Open Directions, then Rink details.",
      "After the game, open Skate log.",
    ],
    picture: stride,
    caption: "Stride on the iPhone Lock Screen",
  },
  gameday: {
    audience: "Captains and alternates",
    tasks: [
      "Check who’s in and who’s missing.",
      "Open Roll call at the rink.",
      "Check goalie coverage before warmup.",
      "Save the result in Wrap-up.",
    ],
    picture: rally,
    caption: "Rally in Android notifications",
  },
};

function column(product: Product, links: Link[], start: number) {
  const { audience, tasks, picture, caption } = roles[product];
  const x = product === "player" ? 54 : 532;
  const width = 434;
  const codes = links.map(({ url, label }, i) => {
    const left = x + (links.length === 1 ? 117 : i * 234);
    return `<g data-link-index="${start + i}" data-link-box="${left} 369 200 235">
      ${qr(url, left, 369, 200)}
      ${text(label, left + 100, 594, 22, 212, "middle")}
    </g>`;
  });
  return `<path d="M${x} 260h${width}" stroke="${APP_MARK_ACCENTS[product].ink}" stroke-width="5"/>
  <g transform="translate(${x + 5} 285) scale(4)">${mark(product, false)}</g>
  ${text(APP_NAMES[product], x + 88, 318, 44, 290)}
  ${text(audience, x + 88, 347, 23, 339)}
  ${codes.join("")}
  <clipPath id="${product}"><rect x="${x}" y="634" rx="22" width="${width}" height="204"/></clipPath>
  <image x="${x}" y="634" width="${width}" height="204" clip-path="url(#${product})" href="${picture}"/>
  ${text(caption, x + width / 2, 873, 22, width, "middle")}
  <g font-family="Helvetica Neue,Arial,sans-serif" font-size="22">
  ${tasks.map((line, i) => `<text x="${x}" y="${928 + i * 32}">${line}</text>`).join("")}
  </g>`;
}

// Link annotations use the same order as the QR codes, including when
// only one product has both downloads.
export function guide(team: string, channels: Channels) {
  const links = apps.flatMap((product) => channels[product]);
  const has = (name: keyof typeof destinations) =>
    links.some((link) => link.label === destinations[name]);
  const tester = has("internal") || has("closed");
  const join = [
    has("testFlight") ? "Install TestFlight on iPhone first." : "",
    tester ? "On Android, use the invited Google account." : "",
  ]
    .filter(Boolean)
    .join(" ");
  const lines = tester
    ? [
        "Lock your phone and compare the next time with Trip. Check the ride home after the game.",
        "Tap Stop following in the app. Reopen it to check that the trip stays off.",
        "Send the app, build, phone and expected times to support@sharpen.here. Omit team details.",
      ]
    : [
        "Check when to leave, arrive and be dressed. After puck drop, you’ll see the scheduled end",
        "and the trip home. Following a trip doesn’t share your location or check you in.",
        "To clear it from your phone, open the game and tap Stop following.",
      ];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1020 1320" width="1020" height="1320" fill="${APP_THEME}">
    <title>Follow your game</title>
    <rect width="1020" height="1320" fill="#fff"/>
    <g transform="translate(17 5) scale(.64)">${header({ app: "sharpen", team, links }, false, 54, 112, 1540)}</g>
    ${text("Follow your game", 54, 163, 76, 890)}
    <g font-family="Helvetica Neue,Arial,sans-serif" font-size="23">
      <text x="54" y="205">${join || "Allow Live Activities on iPhone or notifications on Android."}</text>
      <text x="54" y="236">Tap or scan a code. Sign in with Discord, open a confirmed game and tap <tspan font-weight="bold">Follow trip</tspan>.</text>
    </g>
    ${column("player", channels.player, 0)}
    ${column("gameday", channels.gameday, channels.player.length)}
    <path d="M54 1070H966" stroke="#bfc8cb" stroke-width="2"/>
    ${text(tester ? "Test your game day" : "On your Lock Screen", 54, 1127, 38, 806)}
    <g font-family="Helvetica Neue,Arial,sans-serif" font-size="22">
    ${lines.map((line, i) => `<text x="54" y="${1172 + i * 34}">${line}</text>`).join("")}
    </g>
  </svg>`;
  return { svg, links };
}
