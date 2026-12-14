import type { transport } from "./transport";

// Use only the sheet and frame count supplied by the server. Each held
// drawing lasts two film frames. Both the button and autoplay can stop it.
export function save(net: HTMLElement) {
  const drawing = net.querySelector<SVGUseElement>(".sub-goalie use");
  if (!drawing) return;
  const home = drawing.href.baseVal;
  const sheet = home.split("#")[0];
  const count = Number(drawing.dataset.frames);
  const clock = drawing.animate({ opacity: [1, 1] }, (count * 1000) / 15);
  let raf = 0;
  let frame = -1;
  const seek = () => {
    const next = Math.min(
      count - 1,
      Math.floor((Number(clock.currentTime ?? 0) * 15) / 1000),
    );
    if (frame !== next) {
      frame = next;
      drawing.setAttribute("href", `${sheet}#save${next}`);
    }
    if (clock.playState === "running") raf = requestAnimationFrame(seek);
  };
  const stop = () => {
    clock.onfinish = null;
    clock.cancel();
    cancelAnimationFrame(raf);
    drawing.setAttribute("href", home);
  };
  clock.onfinish = () => {
    cancelAnimationFrame(raf);
    seek();
    net.dispatchEvent(new Event("icefinish"));
  };
  return Object.assign(stop, {
    setPaused(pause: boolean) {
      cancelAnimationFrame(raf);
      if (pause) clock.pause();
      else {
        clock.play();
        seek();
      }
    },
  });
}

export function goalie(
  net: HTMLElement,
  controls: ReturnType<typeof transport>,
) {
  const box = net.closest("#goalie, .guide-scene");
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
      description: "Remy accepts. The spot in the lineup is still empty.",
    },
    { spot: "goal", description: "The Captain places number 30 Remy in goal." },
  ];
  let index = 0;
  const show = (at: number) => {
    const selected = stages[at];
    const pose = poses[at];
    if (!pose) return;
    index = at;
    for (const item of stages) item.dataset.active = String(item === selected);
    if (invite && selected) invite.textContent = selected.dataset.status ?? "";
    const action = at === 2 ? "Remy’s save" : "the goalie alert";
    if (replay) {
      replay.title = `Replay ${action}`;
      replay.setAttribute("aria-label", replay.title);
    }
    if (pause) pause.dataset.pause = action;
    if (at === 1) player.setAttribute("href", `${player.dataset.sheet}#save0`);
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
