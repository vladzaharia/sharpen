// "In?": one question, cut once through letters and ground alike. Above the cut
// the letters are black on lime, below it lime on black.
import {
  BLACK,
  CYAN,
  climb,
  GREEN,
  headline,
  LIME,
  mark,
  net,
  owls,
  path,
  product,
  RED,
  rect,
  ring,
  SNOW,
  signed,
  TAN,
} from "./kit.mjs";

/** The cut lies on top of the question mark's dot, so all that hangs below it hangs in one row. */
function dotTop({ d, h }) {
  const tops = d
    .split("Z")
    .filter(Boolean)
    .map((shape) =>
      Math.min(
        ...[...shape.matchAll(/-?[\d.]+ (-?[\d.]+)/g)].map(([, y]) =>
          Number(y),
        ),
      ),
    );
  return Math.min(...tops.filter((y) => y > h * 0.6));
}

function question({ width, height, x, top, h, w, slip }) {
  const word = headline("In?", h, w);
  const y = top + dotTop(word);
  const reach = width * TAN;
  // Every part goes a little past the cut, under the next one: no seam shows.
  const half = (id, from, to, color, dx, dy) =>
    `<clipPath id="${id}"><path d="M${-width} ${from}H${width * 2}V${to}H${-width}Z"/></clipPath><g clip-path="url(#${id})">${path(word.d, color, ` transform="translate(${x + dx} ${top + dy})"`)}</g>`;
  return (
    rect(0, 0, width, height, LIME) +
    climb(
      x + word.w / 2,
      half("over", -reach, y, BLACK, 0, 0) +
        rect(-width, y, width * 3, height + reach - y, BLACK) +
        half("under", y - 1.5, height + reach, LIME, slip, -2),
    )
  );
}

/* The name stands at the right, where the black is deepest. */
export const cover = () =>
  question({
    width: 2048,
    height: 1152,
    x: 404,
    top: 130,
    h: 740,
    w: 1220,
    slip: 20,
  }) + signed(1614, 976, 104, SNOW, true);
export const discovery = () =>
  question({
    width: 1920,
    height: 1080,
    x: 90,
    top: 145,
    h: 730,
    w: 1720,
    slip: 20,
  }) + signed(1804, 890, 104, SNOW, true);
export const banner = () =>
  question({
    width: 1360,
    height: 480,
    x: 440,
    top: 66,
    h: 350,
    w: 860,
    slip: 10,
  });

/* Discord writes over this one: the blue line, and nothing else. */
export const background = () =>
  rect(0, 0, 2048, 1152, BLACK) +
  climb(1024, rect(-100, 742, 2248, 96, product.ICE.blue));

/* One thing each on the app's own colour, seen as small as a thumbnail. */
const thumb = (color, body) => rect(0, 0, 1024, 1024, color) + body;
export const gameDay = () => thumb(CYAN, net(112, 215, 594, BLACK, 5));
export const lineup = () =>
  thumb(RED, product.sweater("n", owls, { number: "24" }, 72, 46, 880));
/** The end of a blade, and the ring that cuts its hollow. */
export const sharpening = () =>
  thumb(
    GREEN,
    path("M112 514A430 430 0 0 0 912 514V1024H112Z", BLACK) +
      ring(186, 88, 652),
  );
export const general = () =>
  thumb(
    LIME,
    `<circle cx="512" cy="512" r="424" fill="${BLACK}"/>${mark(272, 272, 480)}`,
  );
