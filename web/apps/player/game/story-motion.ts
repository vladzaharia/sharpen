import type { CardKind, Facts } from "./cards";

const OUT = "cubic-bezier(.2,.8,.2,1)";
const SPRING = "cubic-bezier(.2,1.2,.4,1)";
/** When everything under the score comes up. */
const COUNTED = 1500;

/** How long each goal of the count stands. */
export const beatOf = ({ home, away }: Facts["score"]) =>
  Math.min(190, 1300 / Math.max(1, home + away));

/** When the score has its last goal and its winner grows. */
export const wonAt = (score: Facts["score"]) =>
  beatOf(score) * (score.home + score.away) + 200;

/** When my night says MVP. */
export const MVP_AT = 620;

type Move = {
  parts: string[];
  frames: Keyframe[];
  ms: number;
  wait?: number;
  /** Between one part and the next. */
  each?: number;
  easing?: string;
};
const from = (translate: string): Keyframe[] => [
  { opacity: 0, translate },
  { opacity: 1, translate: "0 0" },
];
const SAID = ["word", "line", "sign"];

const movesOf = (score: Facts["score"]): Record<CardKind, Move[]> => ({
  score: [
    {
      parts: ["winning"],
      frames: [{ scale: 1 }, { scale: 1.16, offset: 0.4 }, { scale: 1 }],
      ms: 420,
      wait: wonAt(score),
    },
    { parts: ["lead"], frames: from("0 0"), ms: 300, wait: COUNTED },
    {
      parts: ["foot"],
      frames: [{ translate: "0 80px" }, { translate: "0 0" }],
      ms: 520,
      wait: COUNTED,
      easing: SPRING,
    },
  ],
  steps: [
    { parts: ["word"], frames: from("-30px 2.6px"), ms: 420, wait: 2300 },
  ],
  goal: [
    {
      parts: ["step"],
      frames: [{ translate: "0 110px" }, { translate: "0 0" }],
      ms: 460,
      wait: 140,
      easing: "cubic-bezier(.2,.9,.2,1)",
    },
    {
      parts: ["sweater"],
      frames: [
        { translate: "-58px 46px", opacity: 0 },
        { translate: "-53px 30px", opacity: 1, offset: 0.24 },
        { translate: "-25px -19px", offset: 0.62 },
        { translate: "0 0" },
      ],
      ms: 900,
      wait: 460,
      easing: "ease-in-out",
    },
    { parts: SAID, frames: from("-6px .5px"), ms: 420, wait: 1150, each: 110 },
  ],
  night: [
    {
      parts: ["sweater"],
      frames: [
        { translate: "0 62px" },
        { translate: "0 -4px", offset: 0.65 },
        { translate: "0 0" },
      ],
      ms: 640,
      easing: "ease-out",
    },
    {
      parts: ["word", "line"],
      frames: from("0 10px"),
      ms: 420,
      wait: 420,
      each: 140,
    },
  ],
  season: [
    {
      parts: ["bar"],
      frames: [
        { scale: "1 0" },
        { scale: "1 1.08", offset: 0.7 },
        { scale: "1 1" },
      ],
      ms: 420,
      wait: 300,
      each: 90,
    },
    {
      parts: ["number", "of", "sweater"],
      frames: from("0 10px"),
      ms: 420,
      each: 110,
    },
  ],
});

/** Brings the parts of a page in. A pixel in here is a unit of the drawing. */
export function enter(card: Element, kind: CardKind, score: Facts["score"]) {
  for (const move of movesOf(score)[kind]) {
    const parts = move.parts.flatMap((name) => [
      ...card.querySelectorAll(`[data-part="${name}"]`),
    ]);
    parts.forEach((part, index) => {
      part.animate(move.frames, {
        duration: move.ms,
        delay: (move.wait ?? 0) + index * (move.each ?? 0),
        easing: move.easing ?? OUT,
        fill: "backwards",
      });
    });
  }
}

/** A goal that was just played lands on its step. */
export const hop = (goal: Element) =>
  goal
    .querySelector("[data-hop]")
    ?.animate(
      [
        { translate: "0 7px" },
        { translate: "0 -2px", offset: 0.6 },
        { translate: "0 0" },
      ],
      { duration: 360, easing: OUT },
    );

/** The page that is left flies off, and the next one is there. */
export const fly = (page: Element, back: boolean) =>
  page.animate(
    [{ translate: "0 0" }, { translate: back ? "-108% 9%" : "108% -9%" }],
    { duration: 340, easing: "cubic-bezier(.5,0,.9,.6)", fill: "forwards" },
  );

export const rise = (story: Element) =>
  story.animate(
    [
      { clipPath: "polygon(0 100%, 100% 92%, 100% 100%, 0 100%)" },
      { clipPath: "polygon(0 0, 100% -8%, 100% 100%, 0 100%)" },
    ],
    { duration: 380, easing: OUT },
  );
