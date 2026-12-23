import {
  area,
  band,
  type Club,
  escapeXml,
  f1,
  field,
  HEIGHT,
  INK,
  mix,
  paint,
  polygon,
  read,
  SNOW,
  STUB_X,
  stub,
  TAN,
  ticket,
  WHITE,
  WIDTH,
  words,
} from "../draw";
import type { WeekPicture } from "../spec";
import { emptySweater, sweater } from "./sweater";

const AMBER = "#ffbd60";
/** Width, height and outline of the goalie cut out of the strip when the net is empty. */
const GOALIE = [1136.4, 940] as const;
const GOALIE_PATH =
  "M142 451C141 444 142 437 146 431C151 426 156 422 163 421L202 414C204 414 205 413 206 412C207 411 207 409 207 408C207 408 206 408 206 408L139 151C138 149 137 148 136 147C132 146 130 143 128 139L120 115C119 111 120 108 121 106C123 103 125 101 128 100L144 96C147 95 150 95 153 97C156 99 157 101 158 104L164 130C165 133 164 136 162 139C162 140 161 141 162 143L232 404C233 407 235 408 238 408L256 404C258 404 259 403 260 402C264 393 269 382 276 370C279 366 282 359 286 351C293 337 299 326 303 319C310 308 318 298 326 290C336 280 347 271 360 264C370 258 383 252 398 246C404 244 411 242 419 241C423 240 430 240 439 239C449 238 457 238 462 237C470 236 478 233 484 230C490 227 495 223 499 218C501 216 501 214 499 212L496 208C491 201 487 196 485 193C481 187 478 182 476 176C470 159 466 142 466 124C466 111 467 100 468 91C470 81 472 70 476 60C480 49 485 40 489 34C494 26 500 19 508 14C517 8 526 5 537 2C545 1 555 0 568 0C581 0 591 1 600 2C610 5 620 8 628 14C636 19 642 26 648 34C652 40 656 49 660 60C664 70 667 81 668 91C670 100 670 111 670 124C670 142 667 159 660 176C658 182 655 187 651 193C649 196 646 201 640 208L637 212C636 214 636 216 637 218C642 223 647 227 652 230C659 233 666 236 675 237C680 238 687 238 697 239C706 240 713 240 718 241C725 242 732 244 738 246C753 252 766 258 777 264C789 271 800 280 810 290C815 295 820 301 825 308C827 313 831 319 835 328C842 343 849 353 854 360C855 361 856 362 857 364C861 369 865 373 867 376C868 377 870 377 871 377C872 377 874 377 875 376C876 375 876 373 876 371C871 358 868 345 867 332C865 320 865 306 866 291C867 277 869 265 872 255C875 244 880 233 887 223C896 209 912 199 933 194C936 193 939 193 943 194C945 194 949 195 953 197C961 200 968 202 972 201C978 199 985 195 994 189C1001 183 1007 179 1012 177L1019 175C1030 171 1038 169 1044 168C1053 167 1061 167 1069 169C1091 176 1107 188 1116 207C1123 219 1127 233 1128 247C1130 258 1130 273 1129 290C1128 306 1125 321 1121 335C1117 349 1112 363 1104 378C1101 386 1096 393 1091 401C1088 405 1083 412 1076 420C1068 429 1063 437 1059 442C1056 446 1052 450 1047 453C1041 456 1036 458 1031 459C1027 460 1022 461 1015 462C1002 465 991 467 984 466C983 466 982 466 982 466C980 466 978 466 977 467C974 471 970 476 965 482C957 491 952 497 947 502C940 509 933 515 926 520C911 531 899 538 889 543C876 550 862 554 848 556C836 558 822 557 808 553C800 551 790 548 777 543C775 542 774 542 773 543C772 543 771 544 770 545C770 546 770 546 770 547L769 559C769 559 769 559 769 560C770 576 772 589 775 600C778 615 783 628 790 640C799 654 810 668 825 680C834 688 849 698 868 710L868 710C868 713 869 714 872 715L918 730L955 742L992 753C1004 757 1015 764 1024 775C1034 786 1039 797 1041 809L1043 818C1043 821 1045 822 1047 822L1048 822C1057 823 1066 825 1076 828C1087 832 1095 836 1102 840C1104 841 1107 843 1111 845C1118 849 1123 852 1126 856C1131 862 1134 869 1135 877C1136 883 1137 891 1136 900C1136 904 1134 910 1131 916C1129 920 1128 923 1127 925C1126 929 1123 933 1119 936C1115 939 1111 940 1106 940L668 940C657 940 646 937 634 930C623 923 614 915 609 905L573 838C572 837 571 836 570 836C568 835 567 835 566 836C565 837 564 837 564 838L527 905C522 915 514 923 502 930C491 937 479 940 468 940L30 940C26 940 21 939 17 936C13 933 10 929 9 925C8 923 7 920 5 916C2 910 0 904 0 900C0 891 0 883 1 877C3 869 6 862 10 856C13 852 18 849 25 845C29 843 32 841 34 840C41 836 49 832 60 828C70 825 80 823 88 822L89 822C92 822 93 821 94 818L95 809C97 797 103 786 112 775C122 764 132 757 144 753L181 742L218 730L253 719C254 718 255 718 256 716C257 715 257 714 256 713L249 686C249 683 247 682 244 683L205 690C199 691 194 690 190 686C185 683 182 679 181 673Z";
const WIDE = 68;
const LEFT = 56;
const TOP = 92;
const FLOOR = 268;
const GAP = 7;
const SWEATER = 118;

const slab = (
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  edge?: string,
) => {
  const rise = (w * TAN) / 2;
  return `<path fill="${color}"${edge ? ` stroke="${edge}" stroke-width="3"` : ""} d="${polygon([x, y + rise], [x + w, y - rise], [x + w, y + h - rise], [x, y + h + rise])}"/>`;
};
/** On a slab the words climb about its middle. */
const onSlab = (
  text: string,
  x: number,
  y: number,
  h: number,
  w: number,
  color: string,
  wide = 80,
) =>
  `<g transform="translate(0 ${f1(x * TAN)})">${words(text, x, y, h, w, color, { wide, align: "middle", small: 12 })}</g>`;
const middle = (i: number) => LEFT + WIDE * (i + 0.5);

/** A rink's week: a column a day, the times that are open, and who of the club meets there. */
export function week(
  of: Omit<WeekPicture, "us"> & { us: Club },
  alt: string,
): string {
  const { days, meet, us, word } = of;
  const p = paint(us);
  const dark = of.kind === "drop-in";
  const ground = dark ? p.deep : SNOW;
  const ink = dark ? SNOW : INK;
  const dim = dark ? "#a9c3d6" : "#4c6274";
  const gone = dark ? "#5f7f99" : "#a4b2bc";
  const on = dark ? INK : SNOW;
  const half = (pm: boolean) =>
    Math.max(0, ...days.map((d) => d.times.filter((t) => t.pm === pm).length));
  const am = half(false);
  const pm = half(true);
  const rows = Math.max(1, am + pm);
  const noon = am && pm ? 12 : 0;
  const h = Math.min(58, (FLOOR - TOP - noon - GAP * (rows - 1)) / rows);
  const y0 =
    TOP + Math.max(0, (FLOOR - TOP - noon - rows * (h + GAP) + GAP) / 2);
  const rowOf = (afternoon: boolean, k: number) =>
    y0 + (afternoon ? am + k : k) * (h + GAP) + (afternoon ? noon : 0);
  const places = days.map((d) => {
    const seen = [0, 0];
    return d.times.map((t) => {
      const k = seen[+t.pm] as number;
      seen[+t.pm] = k + 1;
      return rowOf(t.pm, k);
    });
  });
  const strip = of.unread ? AMBER : of.out ? "#c3ced6" : p.field;
  const onStrip = read(strip, INK, WHITE);
  let body = field(ground) + band(326, 700, strip);
  let cut = "";
  for (const m of meet) {
    const x = middle(m.on);
    const y = places[m.on]?.[m.time] ?? FLOOR;
    body += area(
      p.field,
      [x - 34, y - 3],
      [x + 34, y - 9],
      [x + 34, 330],
      [x - 34, 330],
    );
  }
  if (!word) {
    const side = (text: string, y: number) =>
      words(text, 26, y + h / 2 + 8, 15, 28, dim, {
        wide: 72,
        level: true,
        small: 11,
      });
    if (am) body += side("AM", y0);
    if (pm) body += side("PM", rowOf(true, 0));
    if (noon)
      body += `<path stroke="${dim}" stroke-width="2" opacity=".55" d="M26 ${f1(rowOf(true, 0) - noon / 2 - GAP / 2)}H${STUB_X - 20}"/>`;
  }
  // A long day has low rows; the clock stays inside its row.
  const clock = Math.min(20, h * 0.8);
  const small = Math.min(16, h * 0.8);
  days.forEach((d, i) => {
    const x = middle(i);
    if (d.today) body += slab(x - 31, 12, 62, 68, ink);
    const color = d.over ? gone : d.today ? on : ink;
    const head = { wide: 84, align: "middle", level: true } as const;
    body +=
      words(d.day, x, 37, 18, 60, color, { ...head, small: 14 }) +
      words(d.date, x, 73, 28, 60, color, head);
    const ys = places[i] as number[];
    if (d.over || word || !d.times.length) return;
    const [first, last] = [ys[0] as number, ys.at(-1) as number];
    if (d.times.length > 1 && d.times.every((t) => t.full)) {
      const top = Math.min(first, ...ys);
      const end = Math.max(last, ...ys) + h;
      body +=
        slab(x - 29, top + 1, 58, end - top - 2, ground, dim) +
        onSlab("Full", x, (top + end) / 2 + 10, 20, 54, ink);
      return;
    }
    d.times.forEach((t, k) => {
      const y = ys[k] as number;
      if (t.full)
        body +=
          slab(x - 29, y + 1.5, 58, h - 3, ground, dim) +
          (h > 44
            ? onSlab(t.at, x, y + h / 2 - 3, 16, 54, dim) +
              onSlab("Full", x, y + h / 2 + 19, 16, 52, ink)
            : onSlab("Full", x, y + (h + small) / 2, small, 52, ink));
      else if (t.goalie)
        body +=
          slab(x - 31, y, 62, h, AMBER) +
          (h > 44
            ? onSlab(t.at, x, y + h / 2 - 1, 18, 56, INK, 76) +
              onSlab("G", x, y + h / 2 + 21, 18, 56, INK)
            : onSlab(`${t.at} G`, x, y + (h + small) / 2, small, 56, INK, 72));
      else
        body +=
          slab(x - 31, y, 62, h, ink) +
          onSlab(t.at, x, y + (h + clock) / 2, clock, 56, on, 76);
    });
  });
  if (word) body += words(word, 28, 262, 40, STUB_X - 80, ink, { wide: 92 });
  // What is left of the strip for the words after everyone stands on it.
  let lo = 0;
  let hi = STUB_X - 18;
  const taken = (from: number, to: number) => {
    if ((from + to) / 2 > STUB_X / 2) hi = Math.min(hi, from);
    else lo = Math.max(lo, to);
  };
  meet.forEach((m, n) => {
    const numbers = m.numbers.slice(0, 3);
    const step = SWEATER * 0.72;
    const w = (numbers.length - 1) * step + SWEATER;
    const at = Math.max(4, Math.min(STUB_X - 22 - w, middle(m.on) - w / 2));
    body += numbers
      .map((v, i) => sweater(`s${n}${i}`, us, v, at + i * step, 288, SWEATER))
      .reverse()
      .join("");
    taken(at, at + w);
    if (!m.hole) return;
    const tall = 104;
    const gw = (tall * GOALIE[0]) / GOALIE[1];
    const gx = at - gw - 26 > 4 ? at - gw - 18 : at + w + 6;
    const [x0, x1] = [gx - 12, gx + gw + 10];
    body += area(
      AMBER,
      [x0, 326 - x0 * TAN],
      [x1, 326 - x1 * TAN],
      [x1, HEIGHT],
      [x0, HEIGHT],
    );
    cut += `<path transform="translate(${f1(gx)} 298) scale(${(tall / GOALIE[1]).toFixed(4)})" d="${GOALIE_PATH}"/>`;
    if (gx < at) hi = Math.min(hi, x0);
    else lo = Math.max(lo, x1 + 2);
  });
  if (of.wait !== undefined && !meet.length && !word) {
    const at =
      Math.max(66, Math.min(STUB_X - 84, middle(of.wait))) - SWEATER / 2;
    body += emptySweater(
      at,
      288,
      mix(strip, dark ? "#000000" : "#ffffff", 0.16),
      onStrip,
    );
    taken(at, at + SWEATER);
  }
  const room = hi - lo;
  const wide = { wide: 92 };
  if (room > 130) {
    if (dark || room > 420)
      body += words(
        dark ? "Drop-in" : "Stick and Puck",
        lo + 26,
        386,
        room > 420 ? 40 : 34,
        room - 44,
        onStrip,
        wide,
      );
    else
      body +=
        words("Stick", lo + 22, 362, 24, room - 34, onStrip, wide) +
        words("and Puck", lo + 22, 394, 24, room - 34, onStrip, wide);
  }
  const drawn = ticket(
    body,
    stub(
      { ...of.next, rink: of.rink },
      dark ? SNOW : p.deep,
      dark ? INK : p.onDeep,
    ),
    cut,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeXml(alt)}"><title>${escapeXml(alt)}</title>${drawn}</svg>`;
}
