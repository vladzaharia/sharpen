// Framed at 1024 × 576. Leave the moving pieces separate for the preview.
import {
  at,
  dot,
  frost,
  group,
  iceLine,
  ink,
  lime,
  line,
  lineStrong,
  mark,
  oval,
  path,
  raised,
  rect,
  repeat,
  rounded,
  silver,
  snow,
  steel,
} from "./arena.mjs";

const joint = (d, width = 2.2) => line(d, ink, width);
export const rig = (light = frost) =>
  repeat(6, (i) =>
    at(
      -44 + i * 200,
      24,
      1,
      line("M10 0V-30M105 0V-30", steel, 4) +
        rect(0, 0, 116, 26, raised, 3) +
        repeat(5, (j) => rect(5 + j * 22, 5, 18, 14, light, 1)),
    ),
  );
export const stands = (rows = 3) =>
  rect(0, 0, 1024, 576, ink) +
  `<defs><pattern id="stands" patternUnits="userSpaceOnUse" width="37" height="27">${rect(2, 4, 32, 16, raised, 4)}</pattern></defs>` +
  rect(0, 293 - 27 * rows, 1024, 27 * rows, "url(#stands)") +
  repeat(7, (i) =>
    rect(33 + i * 167, 289 - 27 * rows, 5, 4 + 27 * rows, steel),
  ) +
  rect(0, 293, 1024, 8, iceLine) +
  rect(0, 301, 1024, 52, steel) +
  rect(0, 351, 1024, 10, lime) +
  rect(0, 361, 1024, 215, snow);
export const net = () => {
  const back =
    "M573 427L604 235Q606 221 626 220L952 190Q968 188 974 199L1045 402Z";
  const front =
    "M547 434L573 217Q575 196 597 195L923 171Q940 170 941 188L950 416";
  return (
    `<defs><pattern id="mesh" patternUnits="userSpaceOnUse" width="26" height="22" patternTransform="rotate(-4)">${line("M0 0L26 22M26 0L0 22", iceLine, 2.2)}</pattern></defs>` +
    path(back, raised, iceLine, 6) +
    path(back, "url(#mesh)") +
    line(
      "M940 183L963 198M951 414L1038 399M765 179L769 210L781 414M548 433L949 415",
      lineStrong,
      7,
    ) +
    line(front, ink, 22) +
    line(front, silver, 16) +
    line(front, snow, 9) +
    line("M577 214Q578 200 594 199L933 174", frost, 2)
  );
};
export const ice = () =>
  path("M0 390L1024 366V385L0 418Z", frost) +
  path(
    "M260 459C297 428 503 414 717 409L1090 397V456Q807 497 495 494Q166 492 260 459Z",
    frost,
    silver,
    3,
  ) +
  line("M212 452L1024 408", silver, 5) +
  path(
    "M30 540L423 505 213 536ZM681 519L946 480 761 515ZM120 432L251 422 160 434Z",
    frost,
  ) +
  line(
    "M0 486L229 458M9 490L233 460M705 566L1012 465M718 566L1013 470",
    frost,
    2,
  );
export const contact = () =>
  path(
    "M266 493L242 489 344 477 522 466 840 449 900 467 879 472 960 475 836 481 610 491 436 491 387 498Z",
    silver,
  );

// A three-quarter mask with a solid neck guard and an open wire cage.
export const mask = () =>
  rounded(
    "M8 49L8 36Q10 7 36 4H56Q81 5 90 23Q99 39 97 64L94 82L72 93L64 110L51 116L29 113L19 91L6 76Z",
  ) +
  path(
    "M89 26L95 46 91 80 70 91 61 108 51 113 38 112 55 103 62 84 79 68Z",
    silver,
  ) +
  path("M19 25L30 9 54 8 38 14 31 25Z", lime) +
  path("M69 43L86 26 92 43 78 65 87 63 71 80 64 72Z", ink) +
  path("M76 42L88 34 78 55 85 54 69 73 76 52 69 54Z", lime) +
  joint("M17 23L10 19M90 27L95 22M88 66L96 65", 5) +
  rounded(
    "M9 32Q16 29 35 31L59 31L69 36L69 53L58 76L47 96L28 97L16 89L6 75L2 55L3 39Z",
    ink,
    2,
  ) +
  path("M6 45L26 44L62 39L54 66 35 77 12 66Z", steel) +
  path("M27 48L48 46 39 51 26 52Z", silver) +
  line(
    "M11 35L4 51L9 73L23 93L42 95L60 69L68 41L61 35L13 35 M5 57L26 60L63 55M10 73L32 76L54 72M17 85L32 87L49 84M28 35L26 60L32 93M47 35L45 62L37 93",
    silver,
    2.8,
  ) +
  line(
    "M12 35L9 56L13 73L26 92M22 35L20 58L23 75L30 93M56 34L56 55L42 95",
    snow,
    2.2,
  ) +
  line("M28 103L43 104M54 90L61 83M57 96L63 91", ink, 3) +
  dot(82, 21, 3, ink) +
  dot(73, 18, 3, ink) +
  dot(66, 24, 3, ink) +
  dot(86, 74, 3, ink);
const sweater = () =>
  rounded(
    "M381 337L417 265Q424 250 455 241L508 226L577 229L654 234Q701 233 716 259L759 294L731 349L685 339L674 398L463 407L457 356L413 373Z",
    steel,
    7,
  ) +
  path(
    "M456 248L478 243 443 271 410 334 441 348 487 314 468 388 544 379 568 339 597 369 653 330 627 305 644 283 696 327 675 389 485 404 466 392 452 339 411 364 388 340 421 269Z",
    raised,
  ) +
  path(
    "M487 241L512 231 570 234 648 239 685 242 650 256 610 249 593 268 551 277 494 258Z",
    ink,
  ) +
  path("M625 236L670 237Q694 238 710 253L680 250 666 260 625 254Z", iceLine) +
  path("M397 304L410 283 468 316 456 341Z", lime) +
  path("M404 294L406 289 462 324 460 330Z", ink) +
  path("M678 311L701 266 740 282 715 337Z", lime) +
  path("M674 317L686 304 730 321 730 347Z", ink) +
  path(
    "M484 359L516 361 561 362 616 354 670 345 670 363 616 374 509 378 473 373Z",
    lime,
  ) +
  line("M491 253L547 279L562 275L602 247", lime, 7) +
  joint(
    "M644 280L676 320L681 344M485 282L469 308M666 316L661 331M508 347L480 339M601 339L641 313",
    5,
  ) +
  group("translate(529 281) skewX(-11) rotate(-4)", mark(0, 0, 79));
const pants = () =>
  rounded(
    "M464 367L532 378 641 367 674 352 716 401 694 444 600 451 487 436 453 414Z",
    ink,
    7,
  ) + path("M572 406L579 390 608 383 637 391 603 429Z", steel);

// The pads overlap at the knees. The toe of the extended right pad points toward the puck.
const padLeft = () =>
  rounded(
    "M266 418L306 387L371 379L409 366L484 352Q500 350 536 368L567 387L580 405L571 479L290 488Q270 487 263 474L255 441Z",
    snow,
    7,
  ) +
  path(
    "M266 424L309 393 366 386 324 408 295 447 292 478 270 472 259 443Z",
    silver,
  ) +
  path("M309 473L557 446 566 472 297 484Z", silver) +
  path("M296 441L326 407 369 392 347 412 353 451 343 468 311 474Z", ink) +
  path("M306 448L335 420 340 448 329 462 314 464Z", lime) +
  path(
    "M377 389L410 377 389 402 399 449 389 465 367 469 371 451 360 410Z",
    ink,
  ) +
  path(
    "M386 392L399 386 382 407 393 451 385 459 376 461 379 451 369 410Z",
    lime,
  ) +
  path("M411 379L436 371 410 404 417 453 405 462 407 443 397 402Z", silver) +
  line(
    "M443 378L436 399 445 449 440 463 M462 372L456 394 465 447 459 461 M482 369L477 391 487 444 481 459",
    silver,
    5,
  ) +
  joint("M294 474L553 453M331 399L501 363M264 452L278 462", 3.6) +
  path("M504 370L526 378 537 447 523 457 503 456 510 440 497 388Z", steel) +
  line("M493 461L557 459", ink, 4) +
  line("M265 480L286 486L550 480", ink, 5);
const padRight = () =>
  rounded(
    "M561 388L601 367L651 362L707 373L747 385L808 395L845 408L871 433L876 457Q876 470 857 472L602 482L557 481L548 460L550 410Z",
    snow,
    7,
  ) +
  path(
    "M567 392L608 373 651 367 721 382 804 398 845 413 819 411 688 391 630 383Z",
    silver,
  ) +
  path(
    "M560 456L614 462 708 461 829 456 866 443 869 460 847 467 573 478Z",
    silver,
  ) +
  path("M790 399L830 410 853 433 851 451 818 460 794 451 803 422Z", ink) +
  path("M807 411L825 417 843 437 841 448 824 451Z", lime) +
  path("M737 388L769 396 788 417 773 457 745 460 753 445 764 418Z", ink) +
  path("M748 395L764 402 780 419 769 451 759 452 770 418Z", lime) +
  path("M713 389L731 392 747 414 734 450 732 459 718 461 730 415Z", silver) +
  joint(
    "M604 379L690 388L825 411M586 465L790 458L856 452M566 419L562 450L573 467",
    4,
  ) +
  line(
    "M693 393L709 416 696 453M673 393L687 414 675 454M651 390L664 412 652 453",
    silver,
    5,
  ) +
  path("M609 388L634 391 647 411 633 456 610 459 617 424Z", steel) +
  line("M615 398L624 414L621 434", lime, 5) +
  line("M583 476L856 470", ink, 4);
const paddle = () =>
  rounded(
    "M281 180L292 172L425 330L453 343L514 412L544 449Q551 456 568 451L653 438Q671 435 672 453L670 463Q668 472 656 475L542 480L523 476L500 451L423 366Z",
    snow,
    6,
  ) +
  path("M281 181L293 173 318 203 306 213Z", iceLine) +
  line("M282 181L293 173", lime, 7) +
  line("M290 188L298 182M296 195L304 189M302 202L310 196", ink, 3) +
  path("M422 339L505 442 530 470 523 475 499 450 426 367Z", silver) +
  path("M456 366L518 443 505 435 481 413Z", lime) +
  path(
    "M533 456L562 455 648 437Q672 434 671 453L667 467L653 474 542 479 526 476Z",
    ink,
  ) +
  line(
    "M557 459L562 473M567 458L573 472M577 457L584 470M591 454L597 471M604 452L611 469M617 450L625 468M630 449L640 466M644 447L653 464",
    steel,
    4,
  );
const blocker = () =>
  rounded(
    "M369 294Q383 277 416 282L469 308L491 330L483 371L448 403L413 389L357 335L356 309Z",
    snow,
    7,
  ) +
  path(
    "M358 325L370 308 384 324 443 360 459 361 482 344 479 368 445 398 414 383Z",
    silver,
  ) +
  path(
    "M371 304L387 288 412 287 465 313 473 326 457 344 422 325 392 317 382 320Z",
    ink,
  ) +
  path(
    "M379 302L389 295 412 294 453 313 461 323 454 331 420 314 401 308 387 309Z",
    lime,
  ) +
  path("M384 328L419 335 453 352 471 341 465 353 444 374 417 361Z", ink) +
  line("M366 336L415 376 444 389M467 367L455 381", ink, 3.5);
const catcher = () =>
  rounded(
    "M696 310L696 282L684 259Q677 241 687 229L699 225L721 248L728 219Q734 193 752 189L780 188Q812 193 820 231L814 265L785 299L769 340L736 342Z",
    snow,
    7,
  ) +
  path(
    "M688 248L700 243 720 261 737 252 764 276 798 273 769 300 759 335 735 335 708 313Z",
    silver,
  ) +
  path(
    "M730 239L740 207Q749 195 765 195L780 196Q809 202 811 231L804 252L787 271L756 276L733 263Z",
    ink,
  ) +
  line(
    "M742 211L799 243M737 225L794 258M736 242L776 265M755 201L806 228M753 257L784 199M743 247L767 201M765 270L799 210M785 265L805 229",
    lineStrong,
    4,
  ) +
  line("M697 234L719 259 726 267 740 258M765 287L789 275 807 257", ink, 5) +
  path("M699 277L740 294L778 298 769 337 736 339 696 311Z", ink) +
  path("M705 293L737 305 770 309 766 319 737 317 705 306Z", lime) +
  line("M747 327L758 328", silver, 3.5);
export const puck = (x, y, size) =>
  at(
    x,
    y,
    size,
    group(
      "rotate(-12)",
      path("M-24 -5Q0 -22 24 -5V8Q0 24 -24 8Z", ink) +
        oval(0, -5, 24, 9, steel, ink, 3) +
        line("M-14 -7Q0 -11 12 -8", iceLine, 2),
    ),
  );
export const fragments = () =>
  path(
    "M236 493L178 476 223 485ZM253 473L202 440 247 461ZM252 446L234 419 258 439ZM282 502L230 515 258 503ZM259 503L190 528 210 514Z",
    silver,
  ) +
  line(
    "M218 467L226 471M207 458L208 458M271 493L273 493M249 485L255 482M305 495L313 493",
    lineStrong,
    4,
  ) +
  path("M217 425L245 435 230 433ZM222 408L235 424 228 419Z", silver);

/** The order here also establishes which pads, gloves and stick overlap.
 * Left and right are always from the camera. Pivot the pads near their knees
 * (516,411) and (613,417), the stick at the grip (422,339), the mask at (554,248).
 */
export const keeperParts = () => ({
  sweater: sweater(),
  pants: pants(),
  head: group("translate(500 140) rotate(-13 64 88) scale(1.12)", mask()),
  leftPad: padLeft(),
  rightPad: padRight(),
  catcher: catcher(),
  stick: paddle(),
  blocker: blocker(),
});
export const action = () =>
  net() +
  contact() +
  Object.values(keeperParts()).join("") +
  fragments() +
  puck(216, 493, 1.13);
// Keep the puck, both pads and the wordmark inside Discord's central 13:11 crop.
export const save = () =>
  stands() + rig() + ice() + at(54, 57, 0.865, action());
