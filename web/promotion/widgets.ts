import { publicUrl } from "../../src/hosts";
import { CANONICAL_ORIGIN } from "../../src/origin";
import {
  channelName,
  club,
  mark,
  products,
  qr,
  sheet,
  target,
  text,
  VIVID,
} from "./graphics";
import { artworkLinks, type Channels, type Link, type Product } from "./links";
import { installAdvice, promotionTeam } from "./messages";
import type { Phone } from "./steps";

export const widgetExample =
  "Stride shows when to leave, arrive and get dressed. Rally shows one reply missing, four arrivals and one short to start.";

const widgetSetup = {
  iPhone: {
    label: "iPhone preview",
    section: "apple-widget",
    lines: [
      "Tap Edit → Add Widget. Find Stride or Rally.",
      "Choose Next game. Use medium for shortcuts.",
    ],
  },
  Android: {
    label: "Android",
    section: "android-widget",
    lines: [
      "Tap Widgets. Find Stride or Rally.",
      "Drag Next game into place and resize it.",
    ],
  },
};

export const widgetEdition = (phone: Phone) => widgetSetup[phone].label;

function widgetUrl(phone: Phone) {
  return publicUrl(
    `/docs/start/shortcuts#${widgetSetup[phone].section}`,
    CANONICAL_ORIGIN,
  );
}

// Both columns share one setup guide. Print it once when neither app
// has a download. A missing store link must never point at the other app.
function widgetLinks(channels: Channels, phone: Phone): Link[] {
  const chosen = artworkLinks("sharpen", channels);
  if (chosen.some((link) => link.platform && link.platform !== phone))
    throw new Error("Choose one phone for the guide.");
  const guide = {
    label: "Widget guide",
    url: widgetUrl(phone),
  };
  if (chosen.every((link) => !link.platform)) return [guide];
  return chosen.map((link) =>
    link.platform
      ? link
      : {
          ...guide,
          label: link.label,
          channel: guide.label,
        },
  );
}

// The film stays shareable after a store release. The caption carries the
// current downloads and lets someone watching on a phone open the QR target.
export function widgetCaption(team: string, channels: Channels, phone: Phone) {
  const downloads = widgetLinks(channels, phone).filter(
    (link) => link.platform,
  );
  return [
    [promotionTeam(team), "Next game widgets", widgetEdition(phone)]
      .filter(Boolean)
      .join(" · "),
    "Stride shows when to leave, arrive and get dressed. Tap Rink details to check your room.",
    "Captains and alternates can add Rally too. Check goalie coverage, then tap Roll call to mark who’s here.",
    `Add the widgets\n${widgetUrl(phone)}`,
    installAdvice(
      downloads.map((link) => link.channel ?? ""),
      true,
    ),
    ...downloads.map((link) => `${link.label} · ${link.channel}\n${link.url}`),
  ]
    .filter(Boolean)
    .join("\n\n");
}

function heading(app: Product, x: number) {
  const { name, audience } = products[app];
  return (
    `<g transform="translate(${x + 22} 135) scale(2)">${mark(app, true)}</g>` +
    text(name, x + 66, 163, 37, 130, "start", true, VIVID.snow) +
    text(audience, x + 458, 158, 21, 248, "end", false, VIVID[app])
  );
}

function code(link: Link, index: number, count: number) {
  const center = count === 1 ? 858 : 684 + 202 * index;
  return target(
    index,
    center - 99,
    1096,
    198,
    199,
    qr(link.url, center - 76, 1096, 152) +
      text(link.label, center, 1270, 23, 191, "middle", true) +
      (link.channel
        ? text(channelName(link.channel), center, 1293, 20, 191, "middle")
        : ""),
  );
}

export function widgetGuide(
  team: string,
  channels: Channels,
  { phone, image }: { phone: Phone; image: string },
) {
  const links = widgetLinks(channels, phone);
  const advice = installAdvice(links.map((link) => link.channel ?? link.label));
  const title = "Next game widgets";
  // The native captures share a game, with space between rows for these times.
  const moments = [
    "7:30 PM · At home",
    "8:50 PM · On the way",
    "9:18 PM · At the rink",
  ];
  const add = [
    advice,
    "Hold an empty spot on the Home Screen.",
    ...widgetSetup[phone].lines,
  ].filter(Boolean);
  const svg = sheet(
    `${title} · ${phone}`,
    1020,
    1320,
    "#fff",
    `<g transform="translate(38 36) scale(3.2)">${mark("sharpen", false)}</g>
    ${text(title, 105, 80, 53, 525, "start", true)}
    ${text(widgetEdition(phone), 979, team ? 41 : 73, 24, 319, "end", true)}
    ${club(team, 979, 83, 20, 334)}
    <rect x="30" y="115" width="960" height="72" fill="${VIVID.ink}"/>
    ${heading("player", 30)}
    ${heading("gameday", 510)}
    <path d="M510 129v44" stroke="#505658"/>
    <rect x="30" y="187" width="960" height="896" fill="#f3f5f7"/>
    <image x="36" y="239" width="948" height="779" href="${image}"/>
    ${moments
      .map((moment, i) => {
        const y = 222 + 277 * i;
        return (
          `<path d="M58 ${y - 8}h295m314 0h295" stroke="#aebac2"/>` +
          text(moment, 510, y, 24, 294, "middle", true)
        );
      })
      .join("")}
    ${text("“In” is a reply. Mark who’s here in Roll call.", 510, 1059, 22, 912, "middle")}
    ${text("Add a widget", 42, advice ? 1139 : 1155, 40, 518, "start", true)}
    ${add.map((line, i) => text(line, 44, (advice ? 1177 : 1196) + 34 * i, 22, 520)).join("")}
    ${links.map((link, i) => code(link, i, links.length)).join("")}`,
  );
  return { svg, links };
}
