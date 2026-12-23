import {
  type Club,
  f1,
  fill,
  luminance,
  mix,
  paint,
  WHITE,
  words,
  writable,
} from "../draw";

const SHIRT =
  "M75 17Q100 23 125 17L146 25Q144 52 148 76 153 120 154 184 100 197 46 184 47 120 52 76 56 52 54 25Z";
const SLEEVE = "M144 24Q160 28 165 45L190 143 165 151 146 82Z";

/** The back of a club's dark sweater with a number; `id` is its own within the picture. */
export function sweater(
  id: string,
  club: Club,
  number: string,
  x: number,
  y: number,
  size: number,
) {
  const p = paint(club);
  const body = luminance(p.deep) < 0.2 ? p.deep : mix(p.deep, "#000000", 0.6);
  const yoke = mix(body, "#000000", 0.4);
  const seam =
    'fill="none" stroke="#05090d" stroke-width="2.4" stroke-linejoin="round"';
  const sleeve = `<path d="${SLEEVE}" fill="${body}"/><g clip-path="url(#${id}b)"><path d="M136 10H180V54L146 62Z" fill="${yoke}"/><path d="M140 66 178 56 179 61 141 71ZM148 100 190 89 191.5 95 149.5 106ZM156 129 198 118 199.5 124 157.5 135Z" fill="${WHITE}"/><path d="M151 110 193 99 197 114 155 125Z" fill="${p.field}"/><path d="M160 145 196 135.5 200 150 164 158Z" fill="${yoke}"/><path d="M144 60 166 151 158 158 140 84Z" fill="#05090d" opacity=".22"/></g><path d="${SLEEVE}" ${seam}/>`;
  const num = writable(number).slice(0, 2);
  return `<g transform="translate(${f1(x)} ${f1(y)}) scale(${(size / 200).toFixed(4)})"><clipPath id="${id}a"><path d="${SHIRT}"/></clipPath><clipPath id="${id}b"><path d="${SLEEVE}"/></clipPath><g>${sleeve}</g><g transform="translate(200 0) scale(-1 1)">${sleeve}</g><path d="${SHIRT}" fill="${body}"/><g clip-path="url(#${id}a)"><g transform="translate(0 -11)"><path d="M40 0H160V43Q130 52 100 52 70 52 40 43Z" fill="${yoke}"/><path d="M40 43Q70 52 100 52T160 43V47.5Q130 56.5 100 56.5T40 47.5Z" fill="${WHITE}"/></g><path d="M40 146Q100 160 160 146V151Q100 165 40 151Z" fill="${WHITE}"/><path d="M40 154.5Q100 168.5 160 154.5V167Q100 181 40 167Z" fill="${p.field}"/><path d="M40 170.5Q100 184.5 160 170.5V175.5Q100 189.5 40 175.5Z" fill="${WHITE}"/><path d="M146 40Q137 96 146 150L140 200H170V40Z" fill="#05090d" opacity=".2"/></g><path d="M75 17Q100 23 125 17 119 29 100 29.5 81 29 75 17Z" fill="${p.field}"/><path d="M80 19Q100 24 120 19 115 25.5 100 26 85 25.5 80 19Z" fill="#0b0f13" opacity=".55"/>${num && fill(num, 62, 132, 74, 76, WHITE, { level: true, max: 88 })}<path d="${SHIRT}" ${seam}/></g>`;
}

/** A sweater nobody wears yet, 118 wide, on a ground of the colour `strip`. */
export function emptySweater(
  x: number,
  y: number,
  ground: string,
  pen: string,
) {
  const line = `fill="${ground}" stroke="${pen}" stroke-width="5" stroke-dasharray="11 7" stroke-linejoin="round"`;
  return `<g transform="translate(${f1(x)} ${f1(y)}) scale(.59)"><path d="${SLEEVE}" ${line}/><path transform="translate(200 0) scale(-1 1)" d="${SLEEVE}" ${line}/><path d="${SHIRT}" ${line}/>${words("You", 100, 118, 36, 82, pen, { wide: 90, align: "middle", level: true })}</g>`;
}
