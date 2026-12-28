import { sweaterName } from "../../../packages/ui/src/sweater-name";
import {
  type Club,
  escapeXml,
  f1,
  fill,
  luminance,
  mix,
  paint,
  SNOW,
  sign,
  WHITE,
  words,
  writable,
} from "../draw";

const SHIRT =
  "M75 17Q100 23 125 17L146 25Q144 52 148 76 153 120 154 184 100 197 46 184 47 120 52 76 56 52 54 25Z";
const SLEEVE = "M144 24Q160 28 165 45L190 143 165 151 146 82Z";
const OTHER_SIDE = 'transform="translate(200 0) scale(-1 1)"';
const place = (x: number, y: number, size: number) =>
  `transform="translate(${f1(x)} ${f1(y)}) scale(${(size / 200).toFixed(4)})"`;

/** `club` is the club's own color as the body, where a player says he wears it. */
export type Kit = "dark" | "light" | "club";
/** The back carries a name and a number, either of which may be missing; the front the club's sign. */
type Worn = {
  kit?: Kit;
  front?: boolean;
  who?: string;
  number?: string;
  /** On the front: the A or the C. */
  letter?: string;
};

/** The colours of a sweater, made from the club's two. */
function sweaterPaint(club: Club, kit: Kit) {
  const p = paint(club);
  const deep = luminance(p.deep) < 0.2 ? p.deep : mix(p.deep, "#000000", 0.6);
  // The dark sweater with its colors turned round.
  if (kit === "club")
    return {
      body: p.field,
      yoke: deep,
      stripe: deep,
      line: SNOW,
      num: p.ink,
      seam: "#05090d",
    };
  return kit === "light"
    ? {
        body: "#f1f6f8",
        yoke: p.field,
        stripe: deep,
        line: p.field,
        num: deep,
        seam: "#3b4a56",
      }
    : {
        body: deep,
        yoke: mix(deep, "#000000", 0.4),
        stripe: p.field,
        line: WHITE,
        num: WHITE,
        seam: "#05090d",
      };
}

/** A club's sweater, dark unless told; `id` is its own within the picture. */
export function sweater(
  id: string,
  club: Club,
  { kit = "dark", front = false, who, number, letter }: Worn,
  x: number,
  y: number,
  size: number,
) {
  const c = sweaterPaint(club, kit);
  const seam = `fill="none" stroke="${c.seam}" stroke-width="2.4" stroke-linejoin="round"`;
  const sleeve = `<path d="${SLEEVE}" fill="${c.body}"/><g clip-path="url(#${id}b)"><path d="M136 10H180V54L146 62Z" fill="${c.yoke}"/><path d="M140 66 178 56 179 61 141 71ZM148 100 190 89 191.5 95 149.5 106ZM156 129 198 118 199.5 124 157.5 135Z" fill="${c.line}"/><path d="M151 110 193 99 197 114 155 125Z" fill="${c.stripe}"/><path d="M160 145 196 135.5 200 150 164 158Z" fill="${c.yoke}"/><path d="M144 60 166 151 158 158 140 84Z" fill="#05090d" opacity=".22"/></g><path d="${SLEEVE}" ${seam}/>`;
  const name = writable(sweaterName(who ?? "")).toUpperCase();
  const num = writable(number).slice(0, 2);
  const level = { level: true };
  const back =
    `<path d="M75 17Q100 23 125 17 119 29 100 29.5 81 29 75 17Z" fill="${c.stripe}"/><path d="M80 19Q100 24 120 19 115 25.5 100 26 85 25.5 80 19Z" fill="#0b0f13" opacity=".55"/>` +
    (name
      ? words(name, 100, num ? 65 : 98, num ? 14 : 18, 84, c.num, {
          wide: 100,
          align: "middle",
          level: true,
          small: 5,
        })
      : "") +
    (num
      ? fill(num, 62, name ? 139 : 132, name ? 66 : 74, 76, c.num, {
          ...level,
          max: 88,
        })
      : "");
  const chest = () =>
    `<path d="M74 16.5Q100 24 126 16.5L117 34 100 51 83 34Z" fill="${c.stripe}"/><path d="M80 19Q100 25 120 19L113 32 100 44 87 32Z" fill="#0b0f13"/><path d="M80 19Q100 25 120 19L118 23Q100 29 82 23Z" fill="${c.yoke}"/><path d="M92 33 108 39M108 33 92 39M94 39.5 105 44.5M106 39.5 95 44.5" stroke="${WHITE}" stroke-width="2" fill="none"/>${letter ? sign(club, 54, 78, 62) + words(letter, 131, 84, 25, 30, c.num, { wide: 100, align: "middle", level: true }) : sign(club, 64, 62, 72)}`;
  return `<g ${place(x, y, size)}><clipPath id="${id}a"><path d="${SHIRT}"/></clipPath><clipPath id="${id}b"><path d="${SLEEVE}"/></clipPath><g>${sleeve}</g><g ${OTHER_SIDE}>${sleeve}</g><path d="${SHIRT}" fill="${c.body}"/><g clip-path="url(#${id}a)"><g${front ? "" : ' transform="translate(0 -11)"'}><path d="M40 0H160V43Q130 52 100 52 70 52 40 43Z" fill="${c.yoke}"/><path d="M40 43Q70 52 100 52T160 43V47.5Q130 56.5 100 56.5T40 47.5Z" fill="${c.line}"/></g><path d="M40 146Q100 160 160 146V151Q100 165 40 151Z" fill="${c.line}"/><path d="M40 154.5Q100 168.5 160 154.5V167Q100 181 40 167Z" fill="${c.stripe}"/><path d="M40 170.5Q100 184.5 160 170.5V175.5Q100 189.5 40 175.5Z" fill="${c.line}"/><path d="M146 40Q137 96 146 150L140 200H170V40Z" fill="#05090d" opacity=".2"/></g>${front ? chest() : back}<path d="${SHIRT}" ${seam}/></g>`;
}

/** His sweater alone, the thumbnail of his profile. */
export function sweaterBack(
  data: {
    us: Club;
    who?: string;
    number?: string;
    letter?: string;
    open?: string;
  },
  alt: string,
) {
  return small(
    data.open
      ? emptySweater(0, 0, 200, WHITE, paint(data.us).deep, data.open)
      : sweater("s", data.us, { ...data, front: !!data.letter }, 0, 0, 200),
    alt,
  );
}

const small = (drawn: string, alt: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200" role="img" aria-label="${escapeXml(alt)}"><title>${escapeXml(alt)}</title>${drawn}</svg>`;

/** The letters of a club without a logo, on its colour. */
export const crest = (them: Club, alt: string) =>
  small(
    `<rect width="200" height="200" rx="34" fill="${paint(them).field}"/>${sign(them, 18, 18, 164)}`,
    alt,
  );

/** The outline of a sweater as one line round it, to part it from what is behind. */
export const sweaterRim = (
  x: number,
  y: number,
  size: number,
  color: string,
  wide: number,
) =>
  `<g ${place(x, y, size)} fill="${color}" stroke="${color}" stroke-width="${f1((wide * 400) / size)}" stroke-linejoin="round"><path d="${SHIRT}"/><path d="${SLEEVE}"/><path ${OTHER_SIDE} d="${SLEEVE}"/></g>`;

/** A sleeve's line without the part that lies on the shirt. */
const SLEEVE_LINE = "M144 24Q160 28 165 45L190 143 165 151 152.5 106";

/** A sweater nobody wears yet, dashed, on a ground of its own. */
export function emptySweater(
  x: number,
  y: number,
  size: number,
  ground: string,
  pen: string,
  word = "",
) {
  const line = `stroke="${pen}" stroke-width="5" stroke-dasharray="11 7" stroke-linejoin="round"`;
  const sleeve = `<path d="${SLEEVE}" fill="${ground}"/><path d="${SLEEVE_LINE}" fill="none" ${line}/>`;
  return `<g ${place(x, y, size)}>${sleeve}<g ${OTHER_SIDE}>${sleeve}</g><path d="${SHIRT}" fill="${ground}" ${line}/>${words(word, 100, 118, 36, 76, pen, { wide: 90, align: "middle", level: true, small: 12 })}</g>`;
}
