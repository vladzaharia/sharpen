import {
  duration,
  frame,
  lens,
  lights,
  type Paint,
  type Play,
  puckIn,
  shots,
} from "./choreography";

// WebKit resolves a new external fragment after painting. Mount the shots
// together so a hard cut only has to switch the visible group. Each shot
// uses a fixed cast; frames update only its pose and material.
const ns = "http://www.w3.org/2000/svg";
function cast(layer: SVGGElement, sheet: string, name: Play) {
  const takes = shots[name].map(([at]) => {
    const group = document.createElementNS(ns, "g");
    group.setAttribute("visibility", "hidden");
    const parts: SVGUseElement[] = [];
    frame(name, at, 1, (id) => {
      const part = document.createElementNS(ns, "use");
      part.setAttribute("href", `${sheet}#${id}`);
      if (id === "goal") part.classList.add("goal-lamp");
      group.appendChild(part);
      parts.push(part);
    });
    layer.appendChild(group);
    return { group, parts };
  });
  let active: (typeof takes)[number] | undefined;
  let index = 0;
  const paint: Paint = (_, transform, opacity, exposed) => {
    const part = active?.parts[index++];
    if (!part) throw new Error("Missing player in shot");
    if (part.getAttribute("transform") !== transform)
      part.setAttribute("transform", transform);
    if (exposed !== undefined)
      part.setAttribute("stroke-dasharray", `${exposed} 4000`);
    const alpha = String(opacity);
    if (part.style.opacity !== alpha) part.style.opacity = alpha;
  };
  return (t: number, aspect: number) => {
    const take = takes[lens(name, t)];
    if (take !== active) {
      active?.group.setAttribute("visibility", "hidden");
      take?.group.removeAttribute("visibility");
      active = take;
    }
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
  const draw = cast(layer, sheet, name);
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
  let paused = false;
  let aspect = svg.clientWidth / Math.max(1, svg.clientHeight);
  const render = () => {
    const time = from + Number(clock?.currentTime ?? 0) / 1000;
    const view = draw(time, aspect);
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
    if (paused) clock.pause();
    else {
      clock.play();
      tick = requestAnimationFrame(step);
    }
  };
  const run = () => {
    const stage = steps[current++];
    if (!stage) {
      cancelAnimationFrame(tick);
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
  root.classList.add("moving");
  run();

  const reset = () => {
    cancelAnimationFrame(tick);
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
