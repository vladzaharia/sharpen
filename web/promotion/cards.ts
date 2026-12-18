import { leaders, stride } from "./card-gear";
import {
  clean,
  type Data,
  mark,
  products,
  qr,
  teamLines,
  text,
  VIVID,
} from "./graphics";

type Card = Data & { app: "player" | "gameday" };

function brand(app: Card["app"], single: boolean) {
  const { name, audience } = products[app];
  const extra = single ? 135 : 0;
  const accent = VIVID[app];
  return `<path fill="${VIVID.ink}" d="M-60 -60H${491 + extra}L${398 + extra} 237H-60Z"/>
    <g transform="translate(43 47) scale(${single ? 6.5 : 5.7})">${mark(app, true)}</g>
    <g fill="${VIVID.snow}">${text(name, single ? 159 : 143, single ? 144 : 134, single ? 106 : 95, single ? 310 : 245, "start", true)}</g>
    <g fill="${accent}">${text(audience, 48, 205, app === "player" ? 52 : single ? 44 : 37, app === "player" ? 202 : single ? 428 : 335, "start", true)}</g>`;
}

function codes(links: Card["links"]) {
  const single = links.length === 1;
  const side = single ? 338 : 276;
  const top = single ? 151 : 185;
  return links
    .map(({ url, label }, i) => {
      const x = single ? 794 - side / 2 : 430 + 298 * i;
      const name = clean(label);
      const size = single ? 45 : 40;
      const baseline = top + side + (single ? 55 : 52);
      const bottom = baseline + Math.ceil(size * 0.35);
      const width = Math.min(
        side,
        Array.from(name).length * (single ? 25 : 22),
      );
      return `<g data-link-index="${i}" data-link-box="${x} ${top} ${side} ${bottom - top}">
      ${qr(url, x, top, side)}
      ${text(name, x + side / 2, baseline, size, width, "middle", true)}
    </g>`;
    })
    .join("");
}

export function card({ app, team, links }: Card) {
  const single = links.length === 1;
  const club = teamLines(team);
  const title =
    club.length === 0
      ? text(
          products[app].title,
          single ? 794 : 717,
          single ? 102 : 119,
          single ? 51 : 65,
          single ? 367 : 477,
          "middle",
          true,
        )
      : club
          .map((line, i) =>
            text(
              line,
              single ? 794 : 717,
              club.length === 2 ? 78 + 43 * i : single ? 104 : 115,
              club.length === 2 ? 37 : single ? 39 : 48,
              single ? 387 : 508,
              "middle",
            ),
          )
          .join("");
  // Let the stock color and all edge details run past the ⅛-inch bleed.
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1050 600" width="1050" height="600" role="img" fill="${VIVID.ink}">
    <title>${products[app].name}</title>
    <path fill="${VIVID[app]}" d="M-60 -60H1110V660H-60Z"/>
    ${brand(app, single)}
    ${app === "player" ? stride(single) : leaders(single)}
    ${title}
    ${codes(links)}
  </svg>`;
}
