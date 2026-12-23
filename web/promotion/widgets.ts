import { publicUrl } from "../../src/hosts";
import { CANONICAL_ORIGIN } from "../../src/origin";
import { glance, moments } from "./glance";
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
import { apps, artworkLinks, type Channels, type Link } from "./links";
import { installAdvice, promotionTeam } from "./messages";
import type { Phone } from "./steps";
import { measure, paragraph, write } from "./type";

export const widgetExample =
  "Stride shows when to leave, arrive and get dressed. Rally shows one reply missing, four arrivals and one short to start.";

export const widgetSetup = {
  iPhone: {
    label: "iPhone preview",
    section: "apple-widget",
    lines: [
      "Tap Edit, then Add Widget. Find Stride or Rally.",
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

export function widgetUrl(phone: Phone) {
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

export function widgetGuide(
  team: string,
  channels: Channels,
  { phone, paper = "letter" }: { phone: Phone; paper?: Paper },
) {
  const links = widgetLinks(channels, phone);
  const advice = installAdvice(links.map((link) => link.channel ?? link.label));
  const title = "Next game widgets";
  const add = [
    advice,
    "Hold an empty spot on the Home Screen.",
    ...widgetSetup[phone].lines,
    "“In” is a reply. Mark who’s here in Roll call.",
  ].filter(Boolean);
  const svg = page(
    `${title} · ${phone}`,
    `${masthead(title, team, false)}
    ${band(256, 330, VIVID.ink)}
    ${climb(
      apps
        .map((app, i) => {
          const { name, audience } = products[app];
          const x = 54 + i * 466;
          const after = x + 54 + measure(name, 46, { width: 80 }) + 14;
          return `${mark(app, x, 273, 40, true)}${write(name, x + 54, 309, 46, VIVID.white, { width: 80 })}${write(audience, after, 309, 21, VIVID[app], { face: "body" })}`;
        })
        .join(""),
    )}
    ${moments
      .map(({ at, where, player, gameday }, i) => {
        const y = 370 + i * 236;
        return `${write(`${at} PM, ${where.toLowerCase()}`, 54, y, 27, VIVID.ink, { face: "name" })}${glance(54, y + 14, 446, 182, player)}${glance(520, y + 14, 446, 182, gameday)}`;
      })
      .join("")}
    ${climb(write("Add a widget", 54, 1126, 62, VIVID.ink))}
    ${write(widgetEdition(phone), 966, 1066, 24, VIVID.ink, { face: "name", align: "end" })}
    ${paragraph(add, 54, 1166, 22, VIVID.ink, 1.4)}
    ${codes(links, { right: 966, top: 1082, side: 170, size: 24, gap: 26, ink: VIVID.ink })}`,
    paper,
  );
  return { svg, links };
}
