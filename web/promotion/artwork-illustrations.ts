import { type Data, mark, VIVID } from "./graphics";

type App = Data["app"];
const { ink, snow } = VIVID;
const steel = "#415061";
const light = "#bbd0d9";
const navy = "#202a38";

const crest = (app: App, x: number, y: number, scale: number, angle = 0) =>
  `<g transform="translate(${x} ${y}) rotate(${angle}) scale(${scale})">${mark(app, true)}</g>`;

// Keep the ink spots deterministic at every export resolution.
export function spray(
  x: number,
  y: number,
  size: number,
  colour: string,
  angle = 0,
) {
  const chips = Array.from({ length: 36 }, (_, i) => {
    const w = 4 + ((i * 17) % 35),
      h = 3 + ((i * 7) % 10);
    const px = (i * 137) % 510,
      py = Math.floor(((((i * 67) % 232) - 113) * px) / 500);
    return `M${-px} ${py}l${-w} ${-h}h${-Math.round(w / 2)}l${w} ${h * 2}z`;
  });
  return `<path fill="${colour}" transform="translate(${x} ${y}) rotate(${angle}) scale(${size})" d="M0 0L-460 -52 -196 -9 -380 -3 -166 18 -337 43Z${chips.join("")}"/>`;
}

function skate(blue: string) {
  return `<g stroke-linejoin="round">
    <path d="M2 100H201Q196 121 158 121H32Q12 121 2 100" fill="${light}" stroke="${ink}" stroke-width="5"/>
    <path d="M14 61H200L172 85Q156 95 197 99V106H5L4 99Q44 95 14 61ZM62 74Q44 95 66 95H133Q145 87 124 79Z" fill-rule="evenodd" fill="${snow}" stroke="${ink}" stroke-width="5"/>
    <path d="M9 67L3 45Q17 8 12 -25L67 -29Q86 7 120 26L181 35Q208 41 207 64L176 74 109 75Z" fill="${ink}" stroke="${ink}" stroke-width="4"/>
    <path d="M12 43L28 11 24 -10 54 -12 89 30 72 51 31 60ZM152 44Q182 31 197 57L168 56Z" fill="${steel}"/>
    <path d="M18 44L46 37 74 8 88 27 54 54H20ZM62 57L86 46 154 60 102 64Z" fill="${blue}"/>
    <path d="M57 -11L80 -17M64 1L86 -7M76 13L93 3M87 24L101 13M102 33L114 22M118 41L127 28M132 43L144 32" stroke="${snow}" stroke-width="6"/>
  </g>`;
}

function glove(colour: string) {
  const pads = Array.from(
    { length: 4 },
    (_, i) =>
      `<path d="M${i * 18 + 3} 5l17 -1 6 38 -15 8 -7 -13Z" fill="${i === 0 ? colour : steel}" stroke="${ink}" stroke-width="4"/>`,
  );
  return `<g stroke-linejoin="round"><path d="M-9 -54H83L84 -18 73 -10 78 8 79 46 11 53 -13 24 -16 -6 -5 -13Z" fill="${ink}" stroke="${ink}" stroke-width="6"/>
    <path d="M-8 -52H82V-22H-6ZM-12 -8L60 -14 63 0 -12 9Z" fill="${colour}"/>
    <path d="M4 -43H68M8 -34H58" stroke="${ink}" stroke-width="4" stroke-dasharray="9 4 30"/>
    ${pads.join("")}
    <path d="M-11 -11L4 -9 39 19 33 36 5 32 -13 18Z" fill="${navy}" stroke="${ink}" stroke-width="5"/>
    <path d="M-7 -4L2 -3 26 19 6 15Z" fill="${snow}"/>
  </g>`;
}

function helmet(colour: string) {
  return `<g transform="translate(766 98) rotate(15)" stroke-linejoin="round">
    <path d="M-74 3Q-90 -79 0 -87Q79 -89 86 -19L98 -2 81 8 67 75 -2 88 -40 54 -76 34Z" fill="${ink}" stroke="${ink}" stroke-width="7"/>
    <path d="M-74 -8Q-68 -81 6 -82Q57 -80 74 -37L18 -32 -39 3Z" fill="${navy}"/>
    <path d="M-67 -31Q-47 -81 4 -75L-18 -62 -51 -43ZM-6 -74L41 -68 65 -39 46 -43Z" fill="${colour}"/>
    <path d="M-68 -3L-10 -31 68 -32 89 -11 20 -10 -18 -15 -46 11Z" fill="${steel}"/>
    <path d="M-68 -10L-26 -31M-52 -34L-20 -48M-12 -49L23 -55" stroke="${ink}" stroke-width="9"/>
    <path d="M-16 -3L64 -2 46 18 4 34 -5 17Z" fill="${steel}"/>
    <path d="M31 -1L69 0 43 9 19 10ZM-19 -6L4 -6 -5 8Z" fill="${snow}"/>
    <path d="M-5 14L57 18 91 7 88 26 74 55 62 79 22 85 -10 63 -37 13M-12 37L51 45 84 33M-1 59L45 68 75 55M31 18L36 82M62 15L54 80M0 15L14 74" fill="none" stroke="${light}" stroke-width="4"/>
    <path d="M10 73L28 79 69 71 65 84 29 96 14 91Z" fill="${snow}"/>
    <circle cx="-40" cy="18" r="14" fill="${navy}" stroke="${steel}" stroke-width="5"/>
    <circle cx="-40" cy="18" r="4" fill="${snow}"/>
  </g>`;
}

// The trailing leg, near-side skates, jersey and gloves straddle the stick
// shaft. The open part of the stride leaves the headline unobstructed.
export function skater(app: App) {
  const c = VIVID[app];
  return `<g stroke-linejoin="round" stroke-linecap="round">
    <path d="M558 395L444 395 274 485 130 615 190 675 329 571 526 518Z" fill="${ink}"/>
    <path d="M409 429L235 519 174 594 231 559 412 501Z" fill="${navy}"/>
    <path d="M373 456L431 518 408 532 348 466Z" fill="${c}"/>
    <path d="M266 500L318 574 205 657 132 611Z" fill="${snow}" stroke="${ink}" stroke-width="7"/>
    <path d="M223 537L279 599 243 627 181 569Z" fill="${c}"/>
    <path d="M149 593L203 646M237 522L298 585" stroke="${ink}" stroke-width="13"/>
    <g transform="translate(121 555) rotate(37) scale(.87)">${skate(c)}</g>
    <path d="M506 326L592 359 677 417Q809 446 793 506L694 636 611 604 642 518 492 504 427 462Z" fill="${ink}" stroke="${ink}" stroke-width="11"/>
    <path d="M467 427L563 417 738 462 682 472 609 458 568 481 482 462Z" fill="${steel}"/>
    <path d="M475 443L559 465 614 430 712 463 626 463 567 495Z" fill="${navy}"/>
    <path d="M639 426L710 447 652 530 626 518 682 453Z" fill="${c}"/>
    <path d="M606 610L670 512 711 459Q775 430 796 479L793 516 693 655Z" fill="${snow}" stroke="${ink}" stroke-width="8"/>
    <path d="M682 507L714 461Q778 437 792 481L754 471 727 493 699 546 666 575Z" fill="${light}"/>
    <path d="M658 535L747 576 718 612 633 568Z" fill="${c}"/>
    <path d="M665 521L758 560M625 579L709 628" stroke="${ink}" stroke-width="13"/>
    <g transform="translate(622 603) rotate(8) scale(1.13)">${skate(c)}</g>
    <path d="M762 127Q819 119 841 179L874 268 925 323 864 386 782 317 736 224Z" fill="${ink}" stroke="${ink}" stroke-width="12"/>
    <path d="M836 203L867 271 831 304 814 260Z" fill="${steel}"/>
    <path d="M842 241L922 319 873 377 803 311Z" fill="${c}"/>
    <path d="M827 315L879 278M843 336L895 296" stroke="${ink}" stroke-width="9"/>
    <path d="M734 100Q650 95 571 157L529 260 506 321 433 392 486 420 558 404 637 448 715 392 746 328 831 249 812 165Z" fill="${ink}" stroke="${ink}" stroke-width="10"/>
    <path d="M538 215L685 123 631 196 689 310 628 337 572 330 595 303 558 304Z" fill="${navy}"/>
    <path d="M596 160L713 93 813 167 820 206 766 165 712 177 678 151 606 199Z" fill="${c}"/>
    <path d="M566 189L667 142 683 153 586 213ZM676 140L731 188 801 167 748 207 715 196Z" fill="${snow}"/>
    <path d="M516 321L617 370 704 373 678 397 584 376 486 349ZM477 359L629 407 670 405 642 431 546 394 449 386Z" fill="${c}"/>
    <path d="M560 231L584 317 650 350 607 351 550 322Z" fill="${steel}"/>
    <g transform="translate(684 202) skewX(-14) rotate(13) scale(7.2)">${mark(app, true)}</g>
    ${app === "gameday" ? `<path d="M764 208l26 -7 -5 12 -12 4 -8 18 10 -3 5 -6 9 -2 -9 16 -30 7Z" fill="${snow}"/>` : ""}
    ${helmet(c)}
    <path d="M607 146Q568 141 541 165L503 201 455 288 455 331 489 381 574 464 637 403 562 325 627 211Z" fill="${ink}" stroke="${ink}" stroke-width="11"/>
    <path d="M614 165Q580 128 532 190L506 221 613 253 624 214Z" fill="${c}"/>
    <path d="M507 233L607 262 598 277 500 246Z" fill="${snow}"/>
    <path d="M509 251L568 271 513 319 524 346 475 317Z" fill="${steel}"/>
    <path d="M468 345L554 314 616 375 540 427Z" fill="${c}"/>
    <path d="M480 373L568 328M518 410L603 361" stroke="${ink}" stroke-width="13"/>
    <path d="M547 433L626 391 634 407 557 447Z" fill="${snow}"/>
    <path d="M962 293L368 667Q354 678 337 678L186 662Q168 659 161 678L154 700Q153 719 175 723L334 725Q361 722 387 694L978 311Z" fill="${ink}" stroke="${ink}" stroke-width="5"/>
    <path d="M954 305L649 498M566 554L371 680" stroke="${steel}" stroke-width="6"/>
    <path d="M797 423L719 471 726 457 803 410ZM685 496L711 467 678 489Z" fill="${c}"/>
    <path d="M183 664L170 711 284 715 304 677Z" fill="${snow}"/>
    <path d="M201 666L186 714M222 670L206 718M247 670L230 718M268 674L254 718M290 674L271 718" stroke="${light}" stroke-width="6"/>
    <g transform="translate(839 371) rotate(-30) scale(.94)">${glove(app === "sharpen" ? VIVID.gameday : c)}</g>
    <g transform="translate(567 496) rotate(-34) scale(1.16)">${glove(app === "sharpen" ? VIVID.player : c)}</g>
    <path d="M70 724Q113 713 148 725V745Q104 756 70 744Z" fill="${ink}"/>
    <ellipse cx="109" cy="724" rx="40" ry="8" fill="${steel}"/>
  </g>`;
}

function both(half: string, width = 600) {
  return `${half}<g transform="translate(${width}) scale(-1 1)">${half}</g>`;
}

export function mask(app: App) {
  const c = VIVID[app];
  const vents = [
    [88, 414],
    [119, 442],
    [127, 400],
    [153, 460],
    [188, 513],
    [185, 551],
    [210, 584],
  ].map(
    ([x, y]) =>
      `<circle cx="${x}" cy="${y}" r="12" fill="${ink}" stroke="${light}" stroke-width="4"/>`,
  );
  const wing = `<path fill="${light}" d="M283 15Q83 6 38 237L82 154 103 241 75 308 68 356 31 316 74 495 120 522 195 672 300 721 300 684 217 633 183 499 112 359Z"/>
    <path d="M39 257L18 264 26 408 56 440 62 383 93 353 72 283Z" fill="${navy}" stroke="${ink}" stroke-width="9"/>
    <path d="M40 140Q90 24 248 8L209 44 296 151 300 195 263 212 152 97 91 124 250 260 89 220 61 258 31 204Z" fill="${ink}"/>
    <path d="M28 175L65 100 100 81 88 105 162 65 256 179 143 101 88 143 198 223 102 181 37 262Z" fill="${c}"/>
    <path d="M73 224L188 250 152 286 58 319Z" fill="${steel}"/>
    <path d="M36 346L64 398 105 505 167 568 190 649 133 593 111 542 75 527 79 489Z" fill="${ink}"/>
    <path d="M102 455L142 510 214 569 217 683 192 675 157 549 100 505Z" fill="${c}"/>
    <path d="M169 484L200 495 244 572 253 633 213 611Z" fill="${light}"/>
    ${vents.join("")}
    <path d="M218 577L279 635 300 725 231 710Z" fill="${ink}"/>
    <path d="M228 603L276 648 261 660 234 642Z" fill="${c}"/>
    <circle cx="68" cy="234" r="16" fill="${navy}" stroke="${snow}" stroke-width="5"/>
    <path d="M60 234H76M68 226V242" stroke="${snow}" stroke-width="4"/>
    <path d="M77 365L106 281 292 330 263 413 177 414Z" fill="${navy}"/>
    <path d="M109 340L247 363 235 395 183 409 117 375Z" fill="${steel}"/>
    <path d="M112 337L233 363 180 367 139 357Z" fill="${snow}"/>
  `;
  const bars = `M33 265Q107 229 300 278M45 299Q131 270 300 313M290 282L269 354Q262 428 142 407L45 340M50 376L193 475 300 489M93 443L200 523 300 543M161 454L166 495M89 255Q55 307 88 370L136 463M167 261Q125 284 149 291M221 255L206 294M270 357L247 411 231 522M186 422L194 473 215 523M56 294L74 352M248 430L300 435M257 383L300 390`;
  const cage = (
    stroke: string,
    width: number,
  ) => `<g fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round">
    ${both(`<path d="${bars}"/>`)}<path d="M300 277V543M275 291L285 534M325 291L315 534"/>
  </g>`;
  return `<g stroke-linejoin="round">
    <path d="M300 8Q57 -1 29 236L36 355 78 487 115 536 158 628 220 708 300 733 380 708 442 628 485 536 522 487 564 355 571 236Q543 -1 300 8Z" fill="${snow}" stroke="${ink}" stroke-width="19"/>
    <path d="M41 278Q126 228 300 267Q474 228 559 278L542 380 416 508 344 566 256 566 184 508 58 380Z" fill="${ink}"/>
    ${both(wing)}
    <path d="M29 235Q57 -1 300 8Q543 -1 571 236" stroke="${ink}" stroke-width="12" fill="none"/>
    <path d="M161 57L300 9 439 57 373 189 300 250 227 189Z" fill="${ink}"/>
    ${crest(app, 234, 48, 8.25)}
    <path d="M173 53L235 188 300 227 365 188 427 53 371 204 300 246 229 204Z" fill="${c}"/>
    <path d="M247 541L300 564 353 541 344 670 300 702 256 670Z" fill="${steel}"/>
    <path d="M245 554L300 579 355 554 340 664 300 686 260 664Z" fill="${snow}"/>
    <path d="M276 587L281 647M300 597V665M324 587L319 647" stroke="${ink}" stroke-width="12" stroke-linecap="round"/>
    ${cage(ink, 21)}${cage(snow, 11)}
    ${both(`<path d="M32 275L63 271 72 313 43 320Z" fill="${steel}" stroke="${ink}" stroke-width="5"/>
      <circle cx="52" cy="293" r="8" fill="${snow}"/><circle cx="169" cy="490" r="13" fill="${ink}" stroke="${light}" stroke-width="5"/>`)}
  </g>`;
}

function disc(app: App, r: number) {
  return `<g transform="scale(${r / 125})">
    <circle r="125" fill="${ink}" stroke="${navy}" stroke-width="6"/>
    <circle r="107" fill="none" stroke="${steel}" stroke-width="6" stroke-dasharray="2 5"/>
    <circle r="98" fill="none" stroke="${VIVID[app]}" stroke-width="4"/>
    ${crest(app, -68, -68, 8.5)}
  </g>`;
}

function stick(edge: string) {
  const tape = Array.from(
    { length: 10 },
    (_, i) => `M${-151 + i * 29} -220l23 76`,
  ).join("");
  return `<path d="M-800 -319L-300 -226Q-269 -221 -235 -225L107 -236Q159 -239 170 -190L169 -165Q165 -142 129 -138L-217 -134Q-273 -139 -307 -158L-800 -239Z" fill="${ink}" stroke="${ink}" stroke-width="7"/>
    <path d="M-800 -297L-318 -215 -344 -197 -489 -209 -531 -232 -793 -270ZM-524 -203L-409 -186 -389 -171 -498 -185Z" fill="${edge}"/>
    <path d="M-382 -206L-269 -199 -233 -159 -302 -178Z" fill="${steel}"/>
    <path d="M-168 -224L124 -229Q153 -223 161 -199L158 -166Q151 -148 127 -147L-144 -143Z" fill="${snow}"/>
    <path d="${tape}" stroke="${light}" stroke-width="5"/>
    <path d="M-171 -223L-150 -145M-194 -222L-173 -147" stroke="${edge}" stroke-width="11"/>
    <path d="M-94 -205L-9 -204M40 -177L117 -181M100 -159L131 -163" stroke="${steel}" stroke-width="5"/>`;
}

export function faceoff(app: App) {
  return `<g transform="rotate(-20)">
    <g fill="none" stroke="${ink}">
      <circle r="272" stroke-width="15"/>
      <path d="M-813 0H-302M813 0H302" stroke-width="28"/>
      <path d="M-328 -40H-271M-328 40H-271M328 -40H271M328 40H271" stroke-width="8"/>
    </g>
    ${stick(app === "sharpen" ? VIVID.player : VIVID[app])}
    <g transform="rotate(180)">${stick(app === "sharpen" ? VIVID.gameday : snow)}</g>
    ${disc(app, 114)}
  </g>`;
}

// A taped toe turns the puck over. The cuff follows the angle of the shaft.
export function handle(app: App) {
  const c = VIVID[app];
  const tape = Array.from(
    { length: 12 },
    (_, i) => `M${357 + i * 34} 1017l-18 111`,
  ).join("");
  return `<g stroke-linejoin="round">
    <path d="M826 225L254 959Q162 1076 297 1112L693 1158Q750 1164 778 1138L790 1096 784 1044 763 1017Q740 999 703 1003L370 995 894 290Z" fill="${ink}" stroke="${ink}" stroke-width="14"/>
    <path d="M836 241L283 958 280 989 865 253ZM334 997L708 1022 747 1132 301 1084Z" fill="${steel}"/>
    <path d="M301 1004Q249 1005 267 1061L302 1076 316 1012ZM576 655L434 847 402 865 464 771ZM515 671L638 510 618 556Z" fill="${c}"/>
    <path d="M829 217L905 282 856 342 783 280Z" fill="${snow}"/>
    <g transform="rotate(4 530 1079)">
      <path d="M337 1015L692 992Q758 987 776 1029L782 1098Q764 1135 712 1132L316 1119Z" fill="${snow}"/>
      <path d="${tape}" stroke="${light}" stroke-width="8"/>
      <path d="M399 1041L520 1024M546 1084L674 1079M489 1100L572 1096M636 1014L697 1011" stroke="${steel}" stroke-width="5"/>
      <path d="M330 1010L309 1126M355 1010L334 1124" stroke="${ink}" stroke-width="9"/>
    </g>
    <g transform="translate(592 904) rotate(-9)">${disc(app, 98)}</g>
    <path d="M1316 287L922 335 831 374 799 528 872 602 1124 629Z" fill="${navy}" stroke="${ink}" stroke-width="15"/>
    <path d="M941 337L1041 323 1009 613 902 601Z" fill="${c}"/>
    <path d="M968 337L940 604M1022 330L986 608" stroke="${snow}" stroke-width="15"/>
    <g transform="translate(769 417) rotate(124) scale(3.42)">
      ${glove(c)}
      <path d="M10 -52H72V-22H10Z" fill="${c}"/>
      <path d="M9 -46H19M62 -46H71M9 -28H19M61 -28H71" stroke="${ink}" stroke-width="2"/>
      <path fill="${ink}" d="M23 -51H59L55 -23H19Z"/>
      <g transform="translate(40 -37) rotate(-90) scale(1.41) translate(-8 -8)">${mark(app, true)}</g>
    </g>
  </g>`;
}
