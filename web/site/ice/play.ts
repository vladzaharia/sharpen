import {
  duration,
  frame,
  lights,
  type Paint,
  type Play,
  puckIn,
} from "./choreography";

// Keep the same SVG instances throughout the play. Only their pivots and
// visibility change. The sheet comes from the poster, never from input.
function cast(layer: SVGGElement, sheet: string) {
  const pieces: SVGUseElement[] = [];
  let index = 0;
  const paint: Paint = (id, transform, opacity) => {
    let part = pieces[index++];
    if (!part) {
      part = document.createElementNS("http://www.w3.org/2000/svg", "use");
      part.setAttribute("href", `${sheet}#${id}`);
      if (id === "goal") part.classList.add("goal-lamp");
      layer.appendChild(part);
      pieces.push(part);
    }
    if (part.getAttribute("transform") !== transform)
      part.setAttribute("transform", transform);
    const alpha = String(opacity);
    if (part.style.opacity !== alpha) part.style.opacity = alpha;
  };
  return (name: Play, t: number, aspect: number) => {
    index = 0;
    return frame(name, t, aspect, paint);
  };
}

function start(root: HTMLElement, name: Play) {
  const svg = root.querySelector("svg");
  const layer = svg?.querySelector<SVGGElement>(".pack,#play");
  const sheet = svg?.querySelector("use")?.href.baseVal.split("#")[0];
  if (!svg || !layer || !sheet) throw new Error("Missing ice artwork");
  const poster = svg.getAttribute("viewBox") ?? "";
  const draw = cast(layer, sheet);
  const steps: [string, number][] =
    name === "rink"
      ? [
          ["light", lights],
          ["opening", puckIn],
          ["game", duration.rink],
        ]
      : [[name === "skate" ? "skating" : "cleaning", duration[name]]];
  let current = 0;
  let from = 0;
  let clock: Animation | undefined;
  let tick = 0;
  let visible = true;
  let paused = false;
  let aspect = svg.clientWidth / Math.max(1, svg.clientHeight);
  const render = () => {
    const time = from + Number(clock?.currentTime ?? 0) / 1000;
    const view = draw(name, time, aspect);
    if (view !== svg.getAttribute("viewBox")) svg.setAttribute("viewBox", view);
  };
  const size = new ResizeObserver(([entry]) => {
    if (!entry) return;
    const { width, height } = entry.contentRect;
    if (width && height) {
      aspect = width / height;
      render();
    }
  });
  const step = () => {
    render();
    if (clock?.playState === "running") tick = requestAnimationFrame(step);
  };
  const sync = () => {
    if (!clock || clock.playState === "finished") return;
    cancelAnimationFrame(tick);
    if (document.hidden || !visible || paused) clock.pause();
    else {
      clock.play();
      tick = requestAnimationFrame(step);
    }
  };
  const viewport = new IntersectionObserver((entries) => {
    visible = !!entries.at(-1)?.isIntersecting;
    sync();
  });
  const detach = () => {
    viewport.disconnect();
    document.removeEventListener("visibilitychange", sync);
    cancelAnimationFrame(tick);
  };
  const run = () => {
    const stage = steps[current++];
    if (!stage) {
      detach();
      render();
      root.dataset.stage = name === "rink" ? "goal" : "crossed";
      root.dispatchEvent(new CustomEvent("icefinish"));
      return;
    }
    const [label, end] = stage;
    root.dataset.stage = label;
    // A single seekable Web Animation is the time source for all joints,
    // contact points and the camera. No independent loops or finish timers.
    clock = layer.animate({ opacity: [1, 1] }, (end - from) * 1000);
    clock.onfinish = () => {
      clock = undefined;
      from = end;
      run();
    };
    render();
    sync();
  };
  size.observe(svg);
  viewport.observe(root);
  document.addEventListener("visibilitychange", sync);
  root.classList.add("moving");
  run();

  const reset = () => {
    detach();
    size.disconnect();
    if (clock) {
      clock.onfinish = null;
      clock.cancel();
      clock = undefined;
    }
    layer.replaceChildren();
    svg.setAttribute("viewBox", poster);
    root.classList.remove("moving");
    delete root.dataset.stage;
  };
  return Object.assign(reset, {
    setPaused(value: boolean) {
      paused = value;
      sync();
    },
  });
}

export function play(root: HTMLElement, rush: boolean) {
  return start(root, rush ? "skate" : "rink");
}
export function resurface(root: HTMLElement) {
  return start(root, "zam");
}
