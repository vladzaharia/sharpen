import type { ControlWindow, Side } from "./topics";
import type { ControlSample } from "./video-api";

export const controlLimit = 20;

type Cut = {
  job: string;
  side: Side;
  session: boolean;
  viewer?: number;
  shared: ControlWindow[];
  personal: ControlWindow[];
};

// One admitted sample can split at conflicting reviews. Bound that expansion
// and never bridge a gap or turn adjacent pairs into one long observation.
function append(
  windows: ControlWindow[],
  sample: ControlSample,
  start: number,
  end: number,
  control: ControlWindow["control"],
) {
  const last = windows.at(-1);
  if (last?.end === start && last.control === control && start > sample.start)
    last.end = end;
  else if (windows.length < controlLimit) windows.push({ start, end, control });
}

/** One viewer, one projection. Only the original sample object can contribute
 * to its cut. Other samples on the game clock can veto but never fill a gap. */
export class ControlWindows {
  private readonly cuts = new Map<string, Cut>();
  private readonly origins = new WeakMap<ControlSample, Cut>();

  bind(
    clip: string,
    job: string,
    side: Side,
    session: boolean,
    viewer: number | undefined,
    samples: ControlSample[],
  ) {
    if (session && viewer === undefined) return;
    const cut: Cut = { job, side, session, viewer, shared: [], personal: [] };
    this.cuts.set(clip, cut);
    for (const sample of samples) this.origins.set(sample, cut);
  }

  record(
    start: number,
    end: number,
    entries: ControlSample[],
    control: ControlSample["control"],
    number: number | undefined,
  ) {
    if (control === "unknown") return;
    const carrier =
      number !== undefined && entries.every((s) => s.visible?.includes(number))
        ? number
        : undefined;
    for (const sample of entries) {
      const cut = this.origins.get(sample);
      if (!cut) continue;
      const state =
        control === "loose" || control === "contested"
          ? control
          : control === cut.side
            ? "ours"
            : "theirs";
      if (!cut.session) append(cut.shared, sample, start, end, state);
      if (cut.viewer === undefined) continue;
      const mine = state === "ours" && carrier === cut.viewer;
      if (mine || !cut.session)
        append(cut.personal, sample, start, end, mine ? "player" : state);
    }
  }

  forMarker(clip: string, job: string, print?: number) {
    const cut = this.cuts.get(clip);
    if (!cut || cut.job !== job) return;
    const windows =
      print !== undefined && print === cut.viewer ? cut.personal : cut.shared;
    if (windows.length) return windows;
  }
}
