import { type CellyKind, cellyThrough } from "../../packages/ui/src/celly";
import { lineThrough } from "../../packages/ui/src/line-change";
import { type Moves, type Occasion, perform } from "./stage";

/** Each theme's moves are a chunk of their own. */
const chunks = import.meta.glob<{ moves: Moves }>("./*/moves.ts");
const loadMoves = async (id: string) =>
  (await chunks[`./${id}/moves.ts`]?.())?.moves;

const occasions: Partial<Record<CellyKind, Occasion>> = {
  win: "win",
  mvp: "goal",
  goalie: "goal",
  target: "goal",
  best: "goal",
};
const MARK = "data-theme-sheet";
let worn: string | undefined;
let moves: Moves | undefined;
let wanted: string | undefined;
let quiet = () => {};

/** Puts a theme's style sheet on the page and fetches its moves, or takes them
 * off. The Worker linked the sheet already when it knew the theme. */
export function wear(id: string | undefined, sheet: string | undefined) {
  const links = [
    ...document.head.querySelectorAll<HTMLLinkElement>(`link[${MARK}]`),
  ];
  const there = links.find((link) => link.getAttribute("href") === sheet);
  for (const link of links) if (link !== there) link.remove();
  if (sheet && !there) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = sheet;
    link.setAttribute(MARK, "");
    document.head.appendChild(link);
  }
  if (id === worn) return;
  worn = id;
  moves = undefined;
  quiet();
  quiet = () => {};
  if (!id) return;
  loadMoves(id).then(
    (found) => {
      if (!found || worn !== id) return;
      moves = found;
      quiet = answer(found);
      if (wanted === id) putOn(id);
    },
    // Without a signal the page is dressed and stands still.
    () => {},
  );
}

let pressed: DOMRect | undefined;
/** The worn theme answers for the strips and for the line change. */
function answer(own: Moves) {
  const press = ({ target }: Event) => {
    if (target instanceof Element)
      pressed = (target.closest("button") ?? target).getBoundingClientRect();
  };
  addEventListener("click", press, { capture: true, passive: true });
  const stops = [
    cellyThrough((element, kind) =>
      perform(own, occasions[kind] ?? "in", element),
    ),
    lineThrough((panel) => void perform(own, "change", panel)),
  ];
  return () => {
    removeEventListener("click", press, true);
    for (const stop of stops) stop();
  };
}

/** Somebody has said they are in: from the control they pressed. */
export function saidIn() {
  if (moves) perform(moves, "in", document.documentElement, pressed);
}

/** Once, for a theme that was just chosen, as soon as its moves are here. */
export function putOn(id: string) {
  wanted = moves && worn === id ? undefined : id;
  if (moves && worn === id) perform(moves, "on");
}

let kept = "";
let asked: string[] = [];
let listening = false;
const ask = () =>
  navigator.serviceWorker?.ready
    .then(({ active }) => active?.postMessage({ themes: asked }))
    .catch(() => {});
/** The worn theme and the one that is about to come stay on the phone. */
export function keepThemes(ids: (string | undefined)[]) {
  const themes = ids.filter((id) => id !== undefined);
  if (!themes.length || kept === themes.join()) return;
  kept = themes.join();
  asked = themes;
  ask();
  if (listening) return;
  listening = true;
  // A new worker starts with an empty cache of its own.
  navigator.serviceWorker?.addEventListener("controllerchange", ask);
}
