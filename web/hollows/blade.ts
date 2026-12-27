/** The shape and the words of a hollow. The depth is drawn larger than life; the ratio between two
    hollows is the real one: a 1/2″ ring cuts 1.25 times deeper than a 5/8″. */

export const FLAT = "flat";

/** The radius of the ring in inches, or null when the words name no size. */
export function inches(hollow: string): number | null {
  const [, whole, top, bottom] =
    /^(?:(\d+)-)?(\d+)(?:\/(\d+))?/.exec(hollow) ?? [];
  if (!top) return null;
  const size =
    Number(whole ?? 0) + (bottom ? Number(top) / Number(bottom) : Number(top));
  return size > 0 && Number.isFinite(size) ? size : null;
}

export const isFire = (hollow: string) => /FIRE/.test(hollow);

/** How high the arch stands at `u`, from -1 at one edge to 1 at the other, as a share of the width. */
export function arch(hollow: string, u: number): number {
  const size = inches(hollow);
  if (!size) return 0;
  const deep = 0.19 * (0.5 / size);
  const x = Math.abs(u);
  if (isFire(hollow))
    return x < 0.52 ? deep : deep * (1 - ((x - 0.52) / 0.48) ** 2);
  return deep * (1 - u * u);
}

/** `1-1/8" FIRE` as people write it: `1 1/8″ FIRE`. */
export function hollowWords(hollow: string): string {
  return hollow
    .replace(/^FIRE (.+)$/, "$1 FIRE")
    .replace(/^(\d+)-(\d)/, "$1 $2")
    .replace(/^([\d/ ]*\d)(?:["″])?/, "$1″")
    .replace(/"/g, "″");
}

export const hollowSize = (hollow: string) =>
  hollowWords(hollow).replace(" FIRE", "");

/** What the new hollow does, beside the one on the skates now. */
export function sense(from: string | undefined, to: string): string {
  const a = from ? inches(from) : null;
  const b = inches(to);
  if (!from || !a || !b) return "New";
  if (from === to) return "Same as now";
  if (isFire(from) !== isFire(to))
    return isFire(to) ? "Flat middle" : "Round again";
  return b < a ? "Deeper" : "Shallower";
}

/** Deepest first; a FIRE ring stands behind the round one of its size. */
export function byDepth(a: string, b: string): number {
  return (
    (inches(a) ?? 9) - (inches(b) ?? 9) || Number(isFire(a)) - Number(isFire(b))
  );
}

const RIMS: Record<string, string> = {
  "1/4": "#d9a486",
  "5/16": "#c9602b",
  "3/8": "#ec4b45",
  "7/16": "#f5802a",
  "1/2": "#f2ab26",
  "9/16": "#b9d23a",
  "5/8": "#5fbf45",
  "11/16": "#1fa391",
  "3/4": "#1e82c4",
  "13/16": "#7d92cd",
  "7/8": "#7467bd",
  "15/16": "#a77cbf",
  "1": "#df4a86",
};

/** The colour of the ring that cuts this hollow. */
export const rim = (hollow: string) =>
  RIMS[/^[\d/-]+/.exec(hollow)?.[0] ?? ""] ?? "#eef2f4";

const STEPS = 48;

/** Points along the blade, from edge to edge, joined for a path. */
export function along(at: (u: number) => readonly [number, number]): string {
  return Array.from({ length: STEPS + 1 }, (_, step) =>
    at((step / STEPS) * 2 - 1),
  )
    .map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`)
    .join("L");
}

/** The foot of the blade in a box of 100 by 30. */
export const edgeLine = (hollow: string) =>
  along((u) => [50 + u * 50, 30 - arch(hollow, u) * 100]);
