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
import { charcoal, dark, shade } from "./equipment.mjs";
import { action, ice, mask, rig, save, stands } from "./goalie.mjs";
export const hero = () => save() + lockup(206, 103, 66);

export const bannerImage = () =>
  group("translate(0 -80) scale(1.33 1)", stands(2) + ice()) +
  at(299, -90, 1.05, action()) +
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
    "M188 53L223 47H289L324 53L408 84Q420 90 425 108L495 330L399 365L365 264L375 455Q256 480 137 455L147 264L113 365L17 330L87 108Q92 90 104 84Z",
    charcoal,
    10,
  ) +
  path(
    "M203 55L226 47 286 47 308 55Q296 97 256 97Q216 97 203 55Z",
    lime,
    ink,
    8,
  ) +
  path("M221 53H291Q278 76 256 76Q234 76 221 53Z", iceLine) +
  path(
    "M72 173 92 109Q96 94 110 90L193 61Q205 102 256 102Q307 102 319 61L405 92Q418 94 422 115L440 173 375 191 346 148Q256 133 166 148L137 191Z",
    snow,
  ) +
  path(
    "M60 210 146 237 128 287 42 259ZM452 210 366 237 384 287 470 259ZM146 375Q256 393 366 375L368 414Q256 432 144 414Z",
    lime,
  ) +
  line("M42 277 118 302M470 277 394 302M148 432Q256 449 364 432", snow, 10) +
  path("M324 157 356 178 360 263 334 376 295 380 332 290Z", dark) +
  path("M192 176H319V218L260 354H213L270 215H232V241H192Z", snow);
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
    shade,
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
  path("M341 350 282 360 324 361Z M347 352 297 391 336 369Z", "#ffbe55");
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
