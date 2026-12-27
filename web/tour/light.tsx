import type { Box, Placement } from "./place";

/** The lit part of the page, in the window's own pixels. */
export type Hole = Box & {
  /** How much its right end stands higher: a row on the slope is lit along it. */
  rise: number;
  calm: boolean;
};

/** The width of the light's edge. */
export const RIM = 4;

/** One corner after another, always the same number, so that one outline can become the next. */
function outline({ left, top, width, height, rise, calm }: Hole) {
  const right = left + width;
  const bottom = top + height;
  if (!calm)
    return `M${left} ${top + rise}L${right} ${top}L${right} ${bottom - rise}L${left} ${bottom}Z`;
  const r = Math.min(10, width / 2, height / 2);
  return [
    `M${left + r} ${top}`,
    `L${right - r} ${top}Q${right} ${top} ${right} ${top + r}`,
    `L${right} ${bottom - r}Q${right} ${bottom} ${right - r} ${bottom}`,
    `L${left + r} ${bottom}Q${left} ${bottom} ${left} ${bottom - r}`,
    `L${left} ${top + r}Q${left} ${top} ${left + r} ${top}Z`,
  ].join("");
}

const grown = (hole: Hole, by: number): Hole => ({
  ...hole,
  left: hole.left - by,
  top: hole.top - by,
  width: hole.width + 2 * by,
  height: hole.height + 2 * by,
});
const within = (outer: string, inner: string) =>
  `path(evenodd, "${outer}${inner}")`;
const PAGE = "M-99 -99L9999 -99L9999 9999L-99 9999Z";

const shapes = (hole: Hole) => ({
  dim: within(PAGE, outline(hole)),
  ring: within(outline(grown(hole, hole.calm ? 2 : RIM)), outline(hole)),
});

export function Light({
  hole,
  sought,
  moves,
  use,
}: {
  hole: Hole;
  /** The next thing is looked for: the page stays dark, nothing is pointed at. */
  sought: boolean;
  moves: boolean;
  /** The step waits for a press on what is lit. */
  use: boolean;
}) {
  const at = shapes(hole);
  // It opens from the whole window, and closes on the thing.
  const whole = shapes({
    ...hole,
    left: -40,
    top: -80,
    width: innerWidth + 80,
    height: innerHeight + 160,
    rise: 0,
  });
  return (
    <div
      className="tour-light"
      aria-hidden="true"
      data-sought={sought ? "" : undefined}
      data-moves={moves ? "" : undefined}
      data-do={use && !sought ? "" : undefined}
    >
      <i
        className="tour-light__dim"
        style={{ clipPath: at.dim, ["--whole" as string]: whole.dim }}
      />
      <i className="tour-light__clock" />
      <i
        className="tour-light__ring"
        style={{ clipPath: at.ring, ["--whole" as string]: whole.ring }}
      />
    </div>
  );
}

const clamp = (value: number, low: number, high: number) =>
  Math.min(Math.max(value, low), Math.max(low, high));

/** The longest slat, and one that would cross what lies between the two is left out. */
const REACH = { below: 72, across: 40 };

/** The slat that joins the card to what it is about, or none where they do not face each other. */
export function slat(
  hole: Hole,
  card: Box & { rise: number },
  side: Placement["side"],
) {
  const right = card.left + card.width;
  if (side === "right" || side === "left") {
    const y = clamp(
      hole.top + hole.height / 2,
      card.top + card.rise + 30,
      card.top + card.height - 20,
    );
    if (y < hole.top + 8 || y > hole.top + hole.height - 8) return null;
    const near = side === "right" ? card.left + 1 : right - 1;
    const far = side === "right" ? hole.left + hole.width : hole.left;
    if (Math.abs(near - far) > REACH.across) return null;
    if (hole.calm)
      return `path("M${near} ${y - 9}L${far + (side === "right" ? 3 : -3)} ${y}L${near} ${y + 9}Z")`;
    return `path("M${near} ${y - 7}L${far} ${y - 7}L${far} ${y + 7}L${near} ${y + 7}Z")`;
  }
  if (side === "dock") return null;
  const x = clamp(hole.left + hole.width / 2, card.left + 26, right - 26);
  if (x < hole.left || x > hole.left + hole.width) return null;
  const share = (x - hole.left) / hole.width;
  if (side === "below") {
    const from = hole.top + hole.height - hole.rise * share;
    const to = card.top + card.rise * (1 - (x - card.left) / card.width);
    if (to - from > REACH.below) return null;
    if (hole.calm)
      return `path("M${x - 9} ${to + 1}L${x} ${from + 3}L${x + 9} ${to + 1}Z")`;
    return `path("M${x - 5} ${from}L${x + 9} ${from}L${x + 7} ${to + 9}L${x - 7} ${to + 9}Z")`;
  }
  const from = card.top + card.height - 1;
  const to = hole.top + hole.rise * (1 - share);
  if (to - from > REACH.across) return null;
  if (hole.calm)
    return `path("M${x - 9} ${from}L${x} ${to - 3}L${x + 9} ${from}Z")`;
  return `path("M${x - 5} ${from}L${x + 9} ${from}L${x + 7} ${to}L${x - 7} ${to}Z")`;
}

/** Whether a row runs up the slope: the turns of the thing and of all it stands in, together. */
export function climbs(anchor: Element) {
  let sum = 0;
  const turn = (node: Element) => {
    const { transform } = getComputedStyle(node);
    return transform === "none" ? 0 : new DOMMatrixReadOnly(transform).b;
  };
  for (let node: Element | null = anchor; node; node = node.parentElement)
    sum += turn(node);
  // A level row may hold its slanted look one or two boxes further in.
  for (
    let node = anchor.firstElementChild, deep = 0;
    node && deep < 3 && Math.abs(sum) < 0.03;
    node = node.firstElementChild, deep += 1
  )
    sum += turn(node);
  return sum < -0.03;
}
