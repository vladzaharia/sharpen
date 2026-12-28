import type { SceneName, SceneWords } from "./copy.ts";
import { SCENE_ART } from "./scene-art.ts";

// The markup public/scenes.css dresses and public/scenes.js moves. The web app builds the same tree in web/shell/scene.tsx.
export const SCENE_MARK =
  '<svg viewBox="0 0 15 15" width="15" height="15" aria-hidden="true"><path fill="#f3f7f8" d="M3.900 0H15V3H1.500ZM0 4H4L7 7H0ZM15 11H11L8 8H15Z"/><path class="blade" fill="#c9fa3d" d="M11 15H0V12H14Z"/></svg>';

// The sizes the headline is set by: its longest line and its whole length.
export const sceneMeasure = ([first, second]: readonly [string, string]) => ({
  n: Math.max(first.length, second.length),
  m: first.length + second.length + 1,
});

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

export type ScenePage = {
  scene: SceneName;
  words: SceneWords;
  // Trusted markup: the way on (class "er__btn"), then any quieter ways in <div class="er__more">.
  acts: string;
  line?: string;
  // Seconds left before the way on (marked data-wait-for) wakes; "limited" only.
  wait?: number;
};

export const sceneMarkup = ({ scene, words, acts, line, wait }: ScenePage) => {
  const { n, m } = sceneMeasure(words.title);
  const title = words.title
    .map(
      (text) =>
        `<span>${text
          .split(" ")
          .map((word) => `<b>${escapeHtml(word)}</b>`)
          .join(" ")}</span>`,
    )
    .join(" ");
  return `<section class="er" data-scene="${scene}" data-n="${n}" data-m="${m}"${wait === undefined ? "" : ` data-wait="${Math.max(0, Math.ceil(wait))}"`}><div class="er__page"><div class="er__head">${SCENE_MARK}<span>Sharpen</span></div><div class="er__field"><h1 class="er__title">${title}</h1><div class="er__world"><button class="er__stage" type="button" aria-label="${escapeHtml(words.press)}">${SCENE_ART[scene]}</button></div></div><div class="er__foot"><p class="er__line"${scene === "limited" && wait !== 0 ? " data-left" : ""}>${escapeHtml(line ?? words.line)}</p><div class="er__acts">${acts}</div></div></div></section>`;
};
