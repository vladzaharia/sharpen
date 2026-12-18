import { mark, products, qr, teamLines, text, VIVID } from "./graphics";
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
    tasks: [
      'Set travel times in <tspan font-weight="bold">Trip</tspan>.',
      'Check your jersey in <tspan font-weight="bold">Rink details</tspan>.',
      'Open <tspan font-weight="bold">Skate log</tspan> after the game.',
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

function masthead(team: string, links: Link[]) {
  const action = links.every((link) => !link.platform)
    ? "Tap or scan for a guide."
    : "Tap or scan a code.";
  const lines = teamLines(team);
  const labels = lines.map((line, i) =>
    lines.length === 1
      ? text(line, 964, 94, 34, 526, "end")
      : text(line, 964, 80 + 32 * i, 27, 526, "end"),
  );
  return `<path d="M0 0h452l-64 122H0Z" fill="${VIVID.gameday}"/>
    <path d="M0 0h412l-64 122H0Z" fill="${VIVID.player}"/>
    <path d="M0 0h372l-64 122H0Z"/>
    <g transform="translate(56 54) scale(3.25)">${mark("sharpen", true)}</g>
    <g fill="${VIVID.snow}">${text(products.sharpen.name, 119, 98, 46, 181, "start", true)}</g>
    ${labels.join("")}
    ${text("Follow your game", 54, 219, 103, 910, "start", true)}
    <text x="56" y="273" font-size="25">${action} Sign in, open a confirmed game and tap <tspan font-weight="bold">Follow trip</tspan>.</text>`;
}

function band(product: Product, top: number, links: Link[], start: number) {
  const { name, audience } = products[product];
  const { tasks, picture, caption } = roles[product];
  const codes = links.map(({ url, label }, i) => {
    const left = links.length === 1 ? 646 : 530 + i * 232;
    const y = top + 148;
    return `<g data-link-index="${start + i}" data-link-box="${left} ${y} 204 240">
      ${qr(url, left, y, 204)}
      ${text(label, left + 102, y + 233, 23, 198, "middle")}
    </g>`;
  });
  // Both Lock Screen captures use the same 1040 by 488 crop.
  return `<g transform="translate(0 ${top})">
    <path fill="${VIVID[product]}" d="M0 0h1020v404H0Z"/>
    <path d="M0 0h192l-68 130H0Z"/>
    <g transform="translate(54 25) scale(5)">${mark(product, true)}</g>
    ${text(name, 195, 78, 77, product === "player" ? 223 : 186, "start", true)}
    ${text(audience, 197, 122, 28, 294)}
    <g font-size="25">
      ${tasks.map((task, i) => `<path d="M530 ${49 + i * 36}l8-15h12l-8 15Z"/><text x="564" y="${50 + i * 36}">${task}</text>`).join("")}
    </g>
    <image x="56" y="148" width="435" height="${(435 * 488) / 1040}" preserveAspectRatio="xMidYMid meet" href="${picture}"/>
    ${text(caption, 274, 381, 23, 435, "middle")}
  </g>
  ${codes.join("")}`;
}

function footer(links: Link[]) {
  const has = (name: keyof typeof destinations) =>
    links.some((link) => link.label === destinations[name]);
  const setup = [
    has("testFlight") ? "Install TestFlight on iPhone first." : "",
    has("internal") || has("closed")
      ? "On Android, use the invited Google account."
      : "",
  ]
    .filter(Boolean)
    .join(" ");
  const lines = setup
    ? [
        setup,
        "Check when to leave. Tap Stop following. Reopen the app to check it’s off.",
        "Email support@sharpen.here with the app, build and phone model. Omit names.",
      ]
    : [
        "Allow Live Activities on iPhone or notifications on Android.",
        "Check when to leave, dress and head home. Tap Stop following to clear the trip.",
        "Following a trip doesn’t share your location or check you in.",
      ];
  return `<path d="M0 1108h1020v212H0Z"/>
    <path d="M940 1108h40l-32 61h-40Z" fill="${VIVID.player}"/>
    <path d="M980 1108h40l-32 61h-40Z" fill="${VIVID.gameday}"/>
    <g fill="${VIVID.sharpen}">${text(setup ? "Test your game day" : "On your Lock Screen", 54, 1164, 40, 768)}</g>
    <g fill="${VIVID.snow}" font-size="24">
      ${lines.map((line, i) => `<text x="56" y="${1197 + i * 31}">${line}</text>`).join("")}
    </g>`;
}

// PDF annotations use page coordinates and the same order as the codes,
// including when just one role has both downloads.
export function guide(team: string, channels: Channels) {
  const links = apps.flatMap((product) => channels[product]);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1020 1320" width="1020" height="1320" fill="${VIVID.ink}" font-family="Helvetica Neue,Arial,sans-serif">
    <title>Follow your game</title>
    <rect width="1020" height="1320" fill="${VIVID.sharpen}"/>
    ${masthead(team, links)}
    ${band("player", 300, channels.player, 0)}
    ${band("gameday", 704, channels.gameday, channels.player.length)}
    ${footer(links)}
  </svg>`;
  return { svg, links };
}
