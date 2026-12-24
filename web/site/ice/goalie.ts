import { player, SUB_GOALIES } from "../../../src/review/cast.ts";
import type { transport } from "./transport";

// Hold each cel for two frames of the 30 fps film. Only the crop moves,
// keeping one loaded SVG in place through pausing, replay and resizing.
const sub = player(SUB_GOALIES, "Gaffney");

export function save(net: HTMLElement) {
  const drawing = net.querySelector<SVGUseElement>(".sub-goalie use");
  const view = drawing?.ownerSVGElement?.viewBox.baseVal;
  if (!drawing || !view) return;
  const count = Number(drawing.dataset.frames);
  const columns = Number(drawing.dataset.columns);
  const frames = Array.from({ length: count }, (_, i) => {
    const x = -(i % columns) * view.width;
    const y = -Math.floor(i / columns) * view.height;
    return {
      transform: `translate(${x}px, ${y}px)`,
      easing: "steps(1, end)",
      offset: i / count,
    };
  });
  const clock = drawing.animate([...frames, { ...frames.at(-1), offset: 1 }], {
    duration: (count * 1000) / 15,
    fill: "forwards",
  });
  return () => clock.cancel();
}

export function goalie(
  net: HTMLElement,
  controls: ReturnType<typeof transport>,
) {
  const box = net.closest("#goalie");
  const next = box?.querySelector<HTMLButtonElement>("[data-next]");
  const invite = box?.querySelector<HTMLElement>("[data-invitation]");
  const replay = box?.querySelector<HTMLButtonElement>("[data-replay]");
  const pause = box?.querySelector<HTMLButtonElement>("[data-pause]");
  const start = net.getAttribute("aria-label");
  const player = net.querySelector<SVGUseElement>(".sub-goalie use");
  if (!box || !next || !start || !player) return;
  const stages = [...box.querySelectorAll<HTMLElement>("[data-status]")];
  const labels = [...next.querySelectorAll("span")];
  const poses = [
    { spot: "", description: start },
    {
      spot: "bench",
      description: `${sub.name} accepts. The spot in the lineup is still empty.`,
    },
    {
      spot: "goal",
      description: `The Captain places number ${sub.number} ${sub.name} in goal.`,
    },
  ];
  let index = 0;
  const show = (at: number) => {
    const selected = stages[at];
    const pose = poses[at];
    if (!pose) return;
    index = at;
    for (const item of stages) item.dataset.active = String(item === selected);
    if (invite && selected) invite.textContent = selected.dataset.status ?? "";
    const action = at === 2 ? `${sub.name}’s save` : "the goalie alert";
    if (replay) {
      replay.title = `Replay ${action}`;
      replay.setAttribute("aria-label", replay.title);
    }
    if (pause) pause.dataset.pause = action;
    if (at === 1 && !player.hasAttribute("href") && player.dataset.sheet)
      player.setAttribute("href", player.dataset.sheet);
    net.dataset.cover = pose.spot;
    net.setAttribute("aria-label", pose.description);
    for (const [i, label] of labels.entries())
      label.setAttribute("aria-hidden", String(i !== index));
  };
  next.addEventListener("click", () => {
    show((index + 1) % poses.length);
    if (index === 1) controls.reset();
    else controls.start();
  });
  // Replay runs the current scene. Start over returns to the invitation.
  replay?.addEventListener(
    "click",
    () => {
      if (index === 1) show(0);
    },
    { capture: true },
  );
}
