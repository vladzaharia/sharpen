import { equipment } from "./equipment";
import {
  clean,
  club,
  type Data,
  icon,
  products,
  qr,
  sheet,
  text,
  VIVID,
} from "./graphics";

type Card = Data & { app: "player" | "gameday" };

function codes(links: Card["links"]) {
  const single = links.length === 1;
  const side = single ? 306 : 270;
  const y = single ? 157 : 182;
  return links
    .map(({ label, platform, url }, i) => {
      const x = single ? 644 : 435 + 299 * i;
      const mid = x + side / 2;
      const top = platform ?? label;
      const bottom = platform
        ? label === "Android download"
          ? "Download"
          : label
        : "";
      const base = y + side + (single ? 46 : 47);
      const end = base + (bottom ? 39 : 0) + 12;
      return `<g data-link-index="${i}" data-link-box="${x} ${y} ${side} ${end - y}">
     ${qr(url, x, y, side)}
     ${text(clean(top), mid, base, single ? 39 : 36, side, "middle")}
     ${bottom ? text(clean(bottom), mid, base + 39, 30, side + 8, "middle") : ""}
   </g>`;
    })
    .join("");
}

export function card({ app, team, links }: Card) {
  const single = links.length === 1;
  const { name, audience, title } = products[app];
  const width = single ? 490 : 364;
  const right = single ? 797 : 720;
  const teamLabel = club(
    team,
    right,
    single ? 65 : 73,
    28,
    single ? 400 : 530,
    "middle",
  );
  return sheet(
    `${name} · ${audience}`,
    1050,
    600,
    VIVID[app],
    `
   ${icon(app, 48, 48, 84)}
   ${text(name, 147, 118, 84, 300, "start", true)}
   ${text(audience, 48, 184, app === "player" ? 42 : 34, 350)}
   ${equipment(app, 40, 207, width, 355)}
   ${teamLabel}
   ${text(title, right, single ? (team ? 125 : 106) : team ? 145 : 123, single ? 46 : 56, single ? 410 : 532, "middle", true)}
   ${codes(links)}`,
  );
}
