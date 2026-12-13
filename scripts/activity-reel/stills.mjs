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
  lockup,
  mark,
  oval,
  path,
  raised,
  rect,
  rounded,
  selected,
  silver,
  snow,
  steel,
  surface,
} from "./arena.mjs";
import { action, ice, mask, rig, save, stands } from "./goalie.mjs";
export const hero = () => save() + lockup(209, 119, 68);

export const bannerImage = () =>
  group("translate(0 -80) scale(1.33 1)", stands(2) + ice()) +
  at(306, -80, 1, action()) +
  lockup(170, 95, 80);
export const background = () =>
  rect(0, 0, 1024, 576, ink) +
  `<g opacity=".58">${rig(iceLine)}</g>` +
  rect(0, 440, 1024, 8, steel) +
  rect(0, 448, 1024, 29, raised) +
  rect(0, 477, 1024, 6, selected) +
  rect(0, 483, 1024, 93, surface) +
  line("M0 520L1024 498M0 573L1024 542", raised, 3) +
  path("M911 494Q523 530 694 576H1024V493Z", raised, steel, 3) +
  line("M376 529L1024 500", steel, 4) +
  path("M843 504L846 396Q846 369 868 368L1032 354", "none", steel, 12) +
  `<defs><pattern id="backMesh" patternUnits="userSpaceOnUse" width="22" height="16">${line("M0 0L22 16M22 0L0 16", raised, 2)}</pattern></defs>` +
  path("M879 505L883 403Q883 389 910 388L1030 376V502Z", surface, raised, 4) +
  path("M879 505L883 403Q883 389 910 388L1030 376V502Z", "url(#backMesh)") +
  line("M844 503L878 505M850 376L888 391", steel, 4);
export const gameDay = () =>
  rect(0, 0, 512, 512, lime) +
  group("translate(92 53) rotate(-12 170 205) scale(3.52)", mask());
const jersey = () =>
  rounded(
    "M188 53L223 47H289L324 53L408 84Q420 90 425 108L495 330L399 365L365 264V461H147V264L113 365L17 330L87 108Q92 90 104 84Z",
    raised,
    10,
  ) +
  path(
    "M203 55L226 47 286 47 308 55Q296 97 256 97Q216 97 203 55Z",
    lime,
    ink,
    8,
  ) +
  path("M221 53H291Q278 76 256 76Q234 76 221 53Z", iceLine) +
  path("M99 102L188 61 209 86 150 125 112 202 58 199Z", steel) +
  path("M413 102L324 61 303 86 362 125 400 202 454 199Z", steel) +
  path(
    "M56 218L153 248L131 312L35 282Z M456 218L359 248L381 312L477 282Z M151 375H361V424H151Z",
    lime,
  ) +
  path(
    "M44 255L140 286L136 298L40 268Z M468 255L372 286L376 298L472 268Z M151 404H361V414H151Z",
    ink,
  ) +
  path(
    "M173 149L188 281 158 326 173 287 150 263Z M339 149L324 281 354 326 339 287 362 263Z",
    ink,
  ) +
  path("M192 145H320V189L258 345H201L266 190H237V215H192Z", snow);
export const lineup = () =>
  rect(0, 0, 512, 512, frost) + at(13, 9, 0.95, jersey());
export const boot = () =>
  rounded(
    "M44 59L72 51L91 105Q151 118 181 95L192 44H234L222 107L351 200Q394 204 412 212Q441 225 441 263L425 275L63 274Q41 271 42 238L54 143Z",
    snow,
    11,
  ) +
  path(
    "M49 70L67 64 86 112 81 130 56 130Z M194 51H228L217 105 183 119Z",
    lineStrong,
  ) +
  path(
    "M95 165L144 123 185 116 292 193 333 200Q382 222 410 242L403 255 296 244 187 217 147 213Z",
    silver,
  ) +
  path(
    "M53 194L58 143 76 145 153 196 212 202 323 245 243 237 149 219 55 210Z",
    steel,
  ) +
  path(
    "M50 211Q118 197 196 218L300 249 396 261 302 269 198 244Q124 226 49 236Z",
    lime,
    ink,
    6,
  ) +
  path(
    "M346 198L357 206 395 210Q437 214 437 263L368 266Q363 234 337 211Z",
    steel,
  ) +
  line(
    "M178 137L233 117M207 158L261 138M236 179L290 159M265 200L318 180",
    ink,
    11,
  ) +
  path("M78 277H413L391 323H99Z", lineStrong, ink, 8) +
  path("M126 281H218L206 304H140Z M250 281H361L348 304H262Z", ink) +
  rounded(
    "M78 318H415Q438 318 421 335L394 348L116 350Q88 348 78 318Z",
    snow,
    7,
  );
export const sharpening = () =>
  rect(0, 0, 512, 512, steel) +
  dot(355, 418, 75, silver, ink, 9) +
  dot(355, 418, 50, raised) +
  dot(355, 418, 20, frost) +
  at(-4, 0, 1, boot()) +
  path(
    "M343 353L376 341 397 354 473 347 406 374 454 409 386 385 386 434 365 390 334 402 349 374 311 351Z",
    lime,
    ink,
    5,
  ) +
  path("M422 323L486 292 439 334Z M451 368L505 366 466 377Z", lime);
export const general = () =>
  rect(0, 0, 512, 512, snow) +
  line("M256 -12V528", lime, 32) +
  dot(256, 256, 226, "none", silver, 8) +
  group(
    "rotate(-17 256 256)",
    rounded("M55 219H457V303A201 141 0 0 1 55 303Z", steel, 10) +
      line(
        "M85 347L98 372M126 388L131 397M157 405L162 412M193 414L197 421M229 420L233 427",
        iceLine,
        8,
      ) +
      oval(256, 218, 201, 151, ink, ink, 12) +
      oval(256, 218, 192, 142, ink, iceLine, 5) +
      group("translate(0 43) scale(1 .76)", mark(132, 103, 248)),
  );
