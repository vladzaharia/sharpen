import {
  area,
  band,
  escapeXml,
  f1,
  field,
  giant,
  HEIGHT,
  INK,
  SNOW,
  STUB_X,
  stub,
  TAN,
  ticket,
  WHITE,
  WIDTH,
  words,
} from "../draw";

const LIME = "#c9fa3d";
const PALE = "#e6fb9f";
const GREY = "#c3ced6";
const SKATE = {
  w: 922.5,
  h: 874.1,
  d: "M51 96C50 91 51 86 54 81C57 77 60 73 65 72L80 66C84 65 89 64 95 66C100 67 105 70 108 74C111 78 116 84 122 92C134 106 143 117 150 124C152 126 156 130 160 134C168 143 174 149 178 153C185 159 193 164 200 168C209 172 218 176 229 178C235 179 245 180 258 181L264 182C265 182 266 182 267 182C270 183 272 182 272 179C274 175 276 170 278 166C296 128 315 94 336 62C343 52 350 43 356 37C363 29 371 22 380 16C396 6 412 0 428 0C439 0 447 1 454 2C463 4 470 8 476 14C488 25 493 40 492 60C492 69 490 78 488 88C486 93 483 102 479 113C475 123 472 131 470 136C457 177 441 227 420 287C420 288 420 290 421 291C429 303 437 313 444 322L451 329C467 349 479 363 487 372C500 386 514 399 528 410C546 424 562 436 579 446C595 455 614 465 634 474C643 478 653 481 664 484C670 486 680 489 693 491C715 497 732 501 744 506L755 510C774 518 788 523 797 528C811 535 823 543 834 552C854 569 868 590 874 616C876 622 876 632 875 643C874 650 873 655 873 658C873 669 869 679 861 687C853 695 844 699 832 699L828 699C826 699 824 700 824 703C822 709 822 716 822 722C823 729 825 736 828 742C830 747 833 753 838 761C842 767 845 772 846 776C849 781 853 788 857 796C858 798 860 798 862 798L880 798C880 798 880 798 881 798L912 793C915 793 917 793 918 795C920 796 920 798 920 800C920 802 921 805 921 809C922 812 923 815 922 817C922 819 922 822 920 824C909 841 895 851 878 854C849 859 817 863 785 865C765 866 734 867 694 868L644 870C562 873 462 874 344 874L344 874L344 874L344 874L344 874L343 874L343 874L343 874C289 874 249 873 224 873C183 872 143 870 104 868L98 868C82 867 70 866 63 864C50 862 39 859 28 854C24 852 21 850 18 846C16 844 13 840 10 836C7 830 4 826 2 824C0 822 0 821 0 819C1 818 2 817 4 817L28 814L28 814L45 814C47 814 49 813 50 811L53 805C61 789 66 776 68 766C71 754 73 741 74 727C74 719 75 707 74 692C74 691 74 689 73 688C64 682 58 674 55 664C53 660 51 653 47 644C40 628 36 616 34 606C32 592 31 577 33 561C33 551 35 536 38 516L38 516C40 503 45 485 52 463C58 443 62 427 64 416C68 395 71 378 73 366C75 349 76 333 76 316C76 300 76 283 74 266C73 255 72 239 69 217L66 196C64 180 61 158 57 131C54 116 52 104 51 96Z",
};

/** A pair in a slot, or a slot nobody has. */
export type RackSlot = null | "in" | "done" | "not";
export type Rack = {
  day: string;
  date: string;
  /** The arena, under the date; absent while it is not known. */
  arena?: string;
  slots: RackSlot[];
  /** On the strip: the time, or what the session came to. */
  word: string;
  over?: boolean;
};
export type Pair = {
  /** As it is cut, without the inch mark: "1/2", "90/75". */
  hollow: string;
  day: string;
  date: string;
  /** At the foot of the stub: a time. */
  foot: string;
  word: string;
  /** "done" punches the skate out, "off" is grey. */
  tone?: "done" | "off";
};
export type Swap = Pick<Pair, "day" | "date" | "foot" | "word"> & {
  from: string;
  to: string;
};

const svg = (alt: string, drawn: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeXml(alt)}"><title>${escapeXml(alt)}</title>${drawn}</svg>`;
const skate = (x: number, y: number, h: number, color: string) =>
  `<path transform="translate(${f1(x)} ${f1(y)}) scale(${(h / SKATE.h).toFixed(4)})" fill="${color}" d="${SKATE.d}"/>`;
const slab = (x: number, y: number, w: number, h: number, color: string) => {
  const climb = (w * TAN) / 2;
  return area(
    color,
    [x, y + climb],
    [x + w, y - climb],
    [x + w, y + h - climb],
    [x, y + h + climb],
  );
};
/** "1/2" is .5 and "1 1/2" 1.5; a FIRE cut like "90/75" is flat and shallow. */
function radius(hollow: string) {
  const m = hollow.match(/^(?:(\d) )?(\d+)\/(\d+)$/);
  if (!m) return Number(hollow) || 1;
  return Number(m[2]) > 20
    ? 0.9
    : (Number(m[1]) || 0) + Number(m[2]) / Number(m[3]);
}

export type Ring = {
  /** As it is cut, without the inch mark. */
  hollow: string;
  /** Cycles left, of the ring's life. */
  left: number;
  of: number;
  low?: boolean;
};

/** A ring: what is left of it as an arc. */
export function ring({ hollow, left, of, low }: Ring, alt: string) {
  const [cx, cy, r] = [190, 204, 140];
  const share = Math.max(0.004, Math.min(0.996, left / of));
  const x = cx + r * Math.sin(share * 2 * Math.PI);
  const y = cy - r * Math.cos(share * 2 * Math.PI);
  const size = giant(hollow, 84, 176, 6);
  const number = giant(String(left), 120, 176, 8);
  const hot = low ? "#ffbd60" : LIME;
  return svg(
    alt,
    `<path fill="${INK}" d="M0 0H${WIDTH}V${HEIGHT}H0Z"/><circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#27405a" stroke-width="34"/><path fill="none" stroke="${hot}" stroke-width="34" d="M${cx} ${cy - r}A${r} ${r} 0 ${share > 0.5 ? 1 : 0} 1 ${f1(x)} ${f1(y)}"/><path fill="${SNOW}" d="${size.d}" transform="translate(${f1(cx - size.w / 2)} ${f1(cy - size.h / 2)})"/><path fill="${hot}" d="${number.d}" transform="translate(392 104)"/>` +
      words("cycles left", 392, 284, 34, 260, SNOW, {
        wide: 88,
        level: true,
      }),
  );
}

/** The session as a rack: a pair hangs in a taken slot, a free slot is a hole. */
export function rack(
  { day, date, arena = "", slots, word, over }: Rack,
  alt: string,
) {
  const bg = over ? GREY : LIME;
  const cols = slots.length <= 5 ? slots.length : Math.ceil(slots.length / 2);
  const cw = (STUB_X - 40) / cols;
  const ch = 276 / Math.ceil(slots.length / cols);
  const k = Math.min((cw - 14) / SKATE.w, (ch - 16) / SKATE.h);
  const w = SKATE.w * k;
  const h = SKATE.h * k;
  let body = field(bg);
  let cut = "";
  slots.forEach((slot, i) => {
    const x = 14 + (i % cols) * cw + (cw - w) / 2;
    const y =
      34 +
      Math.floor(i / cols) * ch +
      (ch - h) / 2 -
      (x + w / 2 - 260) * TAN * 0.55;
    if (slot)
      body +=
        slab(x - 5, y - 6, w + 10, h + 12, INK) +
        skate(
          x + w * 0.1,
          y + h * 0.1,
          h * 0.8,
          slot === "done" ? WHITE : slot === "not" ? "#8b98a0" : bg,
        );
    else cut += skate(x, y, h, "#000");
  });
  const light = over ? SNOW : LIME;
  body +=
    band(346, 700, INK) +
    words(word, 26, 392, 38, STUB_X - 60, light, { wide: 92 });
  return svg(
    alt,
    ticket(body, stub({ day, date, rink: arena }, INK, light), cut),
  );
}

/** A pair: its hollow over the blade it makes. */
export function pair(
  { hollow, day, date, foot, word, tone }: Pair,
  alt: string,
) {
  const bg = tone === "off" ? GREY : tone === "done" ? SNOW : LIME;
  const light = tone ? SNOW : LIME;
  const deep =
    tone === "off" ? 0 : Math.max(20, Math.min(84, 32 / radius(hollow)));
  const edge = 256;
  const figures = giant(hollow, 206, tone === "done" ? 360 : 440, 14);
  const x = tone === "done" ? 26 : (STUB_X - figures.w) / 2 - 12;
  return svg(
    alt,
    ticket(
      field(bg) +
        `<path fill="${INK}" d="${figures.d}" transform="translate(${f1(x)} 34)"/>` +
        `<path fill="${INK}" d="M0 ${edge}L16 ${edge}Q${STUB_X / 2} ${f1(edge + 2 * deep)} ${STUB_X - 16} ${edge}L${STUB_X} ${edge}V${HEIGHT}H0Z"/>` +
        words(word, 26, 390, 34, STUB_X - 60, light, { wide: 92, level: true }),
      stub({ day, date, rink: foot }, INK, light),
      tone === "done" ? skate(408, 28, 100, "#000") : "",
    ),
  );
}

/** From one hollow to another: the old one an outline, the new one full. */
export function swap({ from, to, day, date, foot, word }: Swap, alt: string) {
  const half = (x: number, w: number, hollow: string, full: boolean) => {
    const deep = Math.max(16, Math.min(66, 25 / radius(hollow)));
    const edge = 256;
    const figures = giant(hollow, 150, w - 40, 9);
    const look = `fill="${full ? INK : "none"}" stroke="${INK}" stroke-width="${full ? 0 : 4}" stroke-linejoin="round"`;
    return `<path ${look} d="M${x} ${edge}L${x + 8} ${edge}Q${x + w / 2} ${f1(edge + 2 * deep)} ${x + w - 8} ${edge}L${x + w} ${edge}V${full ? 500 : 338}H${x}Z"/><path ${look} d="${figures.d}" transform="translate(${f1(x + (w - figures.w) / 2)} 72)"/>`;
  };
  return svg(
    alt,
    ticket(
      area(PALE, [0, 0], [262, 0], [226, HEIGHT], [0, HEIGHT]) +
        area(LIME, [262, 0], [STUB_X, 0], [STUB_X, HEIGHT], [226, HEIGHT]) +
        half(16, 212, from, false) +
        half(262, 270, to, true) +
        area(INK, [0, 344], [STUB_X, 344], [STUB_X, HEIGHT], [0, HEIGHT]) +
        words(word, 26, 391, 32, STUB_X - 60, LIME, { wide: 88, level: true }),
      stub({ day, date, rink: foot }, INK, LIME),
    ),
  );
}
