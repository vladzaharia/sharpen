import { equipment } from "./equipment";
import {
  club,
  type Data,
  downloadLabel,
  icon,
  products,
  qr,
  sheet,
  target,
  text,
  VIVID,
} from "./graphics";

type Card = Data & { app: "player" | "gameday" };

function codes(links: Card["links"], color: string) {
  const single = links.length === 1;
  const side = single ? 292 : 262;
  const top = single ? 177 : 194;
  return links
    .map((link, i) => {
      const { title, detail } = downloadLabel(link);
      const mid = single ? 793 : 574 + 292 * i;
      const base = top + side + 48;
      const bottom = base + (detail ? 39 : 0) + 12;
      const width = single ? 404 : 282;
      return target(
        i,
        mid - width / 2,
        top,
        width,
        bottom - top,
        qr(link.url, mid - side / 2, top, side) +
          text(title, mid, base, single ? 44 : 39, width, "middle") +
          (detail
            ? text(detail, mid, base + 39, 32, width, "middle", false, color)
            : ""),
      );
    })
    .join("");
}

export function card({ app, team, links }: Card) {
  const single = links.length === 1;
  const { name, audience, title } = products[app];
  const color = VIVID[app];
  // The ink and app colour extend 40 units beyond trim for ⅛-inch bleed.
  const split = single ? 534 : 404;
  const mid = single ? 793 : 720;
  const headline = single ? 51 : 63;
  const baseline = (single ? 117 : 128) + (team ? 36 : 0);
  return sheet(
    `${name} · ${audience}`,
    1050,
    600,
    VIVID.ink,
    `<rect x="-40" y="-40" width="${split + 40}" height="680" fill="${color}"/>
   ${icon(app, 44, 45, 76)}
   ${text(name, 135, 110, 78, 245, "start", true)}
   ${text(audience, 44, 174, app === "player" ? 43 : single ? 38 : 32, split - 76)}
   ${equipment(app, 24, 207, split - 48, 354)}
   <g fill="${VIVID.snow}">
     ${club(team, mid, 80, 29, single ? 412 : 536, "middle")}
     ${text(title, mid, baseline, headline, single ? 418 : 550, "middle", true, color)}
     ${codes(links, color)}
   </g>`,
  );
}
