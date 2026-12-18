import { club, icon, products, qr, sheet, text, VIVID } from "./graphics";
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

const roles = {
  player: {
    tasks: [
      'Set travel times in <tspan font-weight="bold">Trip</tspan>.',
      'Check your jersey in <tspan font-weight="bold">Rink details</tspan>.',
      "Check when you’ll get home.",
    ],
    picture: stride,
    caption: "iPhone Lock Screen",
  },
  gameday: {
    tasks: [
      "Check goalie coverage.",
      'Mark arrivals in <tspan font-weight="bold">Roll call</tspan>.',
      'Save the score in <tspan font-weight="bold">Wrap-up</tspan>.',
    ],
    picture: rally,
    caption: "Android notifications",
  },
};

function masthead(team: string) {
  return `<rect width="1020" height="271" fill="${VIVID.sharpen}"/>
  ${icon("sharpen", 56, 49, 61)}
  ${text("Sharpen", 134, 97, 49, 260, "start", true)}
  ${club(team, 964, 91, 30, 536)}
  ${text("Follow your game", 53, 195, 98, 912, "start", true)}
  <text x="56" y="247" font-size="26">Open a game you’re in and tap <tspan font-weight="bold">Follow trip</tspan> in the app.</text>`;
}

function band(product: Product, top: number, links: Link[], start: number) {
  const { name, audience } = products[product];
  const { tasks, picture, caption } = roles[product];
  const codes = links.map(({ url, label, platform }, i) => {
    const left = links.length === 1 ? 646 : 530 + i * 232;
    const y = top + 153;
    const channel = platform === "iPhone" ? `iPhone · ${label}` : label;
    return `<g data-link-index="${start + i}" data-link-box="${left} ${y} 204 242">
      ${qr(url, left, y, 204)}
      ${text(channel, left + 102, y + 233, 23, 202, "middle")}
    </g>`;
  });
  return `<g transform="translate(0 ${top})">
    <rect width="1020" height="132" fill="${VIVID[product]}"/>
    ${icon(product, 56, 26, 80)}
    ${text(name, 158, 70, 66, 310, "start", true)}
    ${text(audience, 160, 106, 28, 328)}
    <g font-size="24">
      ${tasks.map((task, i) => `<text x="530" y="${42 + i * 34}">${task}</text>`).join("")}
    </g>
    <image x="56" y="153" width="435" height="${(435 * 488) / 1040}" preserveAspectRatio="xMidYMid meet" href="${picture}"/>
    ${text(caption, 274, 386, 23, 435, "middle")}
  </g>
  ${codes.join("")}`;
}

function footer(links: Link[], edition: Edition) {
  const advice = installAdvice(links.map((link) => link.label));
  const tester = edition === "internal" || edition === "closed";
  const lines = [
    advice ||
      (links.every((link) => !link.platform)
        ? "Scan a code to open the guide for your role."
        : "Allow Live Activities on iPhone or notifications on Android."),
    ...(tester
      ? [
          links.some((link) => link.platform === "Android")
            ? "Check the times in Trip. Tap Stop following in the app or Unpin on Android."
            : "Check the times in Trip. Tap Stop following in the app, then reopen it.",
          "Email support@sharpen.here with the app, build and phone model. Omit names.",
        ]
      : [
          "See when to leave, get dressed and head home. Tap Stop following to clear the trip.",
          "Following a trip doesn’t share your location or check you in.",
        ]),
  ];
  return `<rect y="1109" width="1020" height="211" fill="${VIVID.ink}"/>
    <g fill="${VIVID.sharpen}">${text(tester ? "Test your game day" : "On your phone", 54, 1163, 42, 768, "start", true)}</g>
    <g fill="${VIVID.snow}" font-size="24">
      ${lines.map((line, i) => `<text x="56" y="${1198 + i * 31}">${line}</text>`).join("")}
    </g>`;
}

// Link boxes keep sheet coordinates even when only one role has two downloads.
export function guide(team: string, channels: Channels, edition: Edition) {
  const links = apps.flatMap((product) => channels[product]);
  const svg = sheet(
    "Follow your game",
    1020,
    1320,
    "#fff",
    [
      masthead(team),
      band("player", 271, channels.player, 0),
      band("gameday", 690, channels.gameday, channels.player.length),
      footer(links, edition),
    ].join(""),
  );
  return { svg, links };
}
