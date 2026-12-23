import { along, arch, FLAT, hollowSize, isFire, rim } from "./blade";

/** One blade on the ice. `old` is the steel before a change, `ask` a hollow nobody offers yet. */
export type BladeView = {
  hollow: string;
  worn?: number;
  kind?: "now" | "old" | "ask";
  /** Words in place of the size. */
  word?: string;
};

type Standing = BladeView & {
  x: number;
  w: number;
  lift: number;
  front: number;
  from: string;
  wear: number;
  stamp: HTMLSpanElement;
};

const SVG = "http://www.w3.org/2000/svg";
const PRE = "stride-skates";

/** The steel is black on every cloth. An old blade lets the cloth through. */
const STEEL = "#000";
const PAINT = {
  now: { fill: STEEL },
  face: { fill: "#1a2226" },
  line: { fill: "none", stroke: "#f3f7f8" },
  old: { fill: STEEL, "fill-opacity": "0.34" },
  oldface: { fill: STEEL, "fill-opacity": "0.18" },
  oldline: { fill: "none", stroke: "#f3f7f8" },
  gone: { fill: "none", stroke: STEEL },
  ask: { fill: "none", stroke: STEEL },
};

const path = (d: string, name: keyof typeof PAINT) => {
  const node = document.createElementNS(SVG, "path");
  node.setAttribute("d", d);
  node.setAttribute("class", `${PRE}__${name}`);
  for (const [key, value] of Object.entries(PAINT[name]))
    node.setAttribute(key, value);
  return node;
};

function wheelOf(hollow: string) {
  const wheel = document.createElementNS(SVG, "svg");
  wheel.setAttribute("viewBox", "0 0 100 100");
  wheel.setAttribute("class", `${PRE}__wheel`);
  const fire = isFire(hollow);
  const ring = (r: number, stroke: string, width: number, dash?: string) => {
    const node = document.createElementNS(SVG, "circle");
    for (const [name, value] of Object.entries({
      cx: 50,
      cy: 50,
      r,
      fill: "none",
      stroke,
      "stroke-width": width,
      ...(dash ? { "stroke-dasharray": dash, opacity: 0.7 } : {}),
    }))
      node.setAttribute(name, String(value));
    return node;
  };
  for (const part of [
    ring(31, fire ? "#fff" : "#15191b", 32),
    ring(44, rim(hollow), 9),
    ring(21, fire ? "#15191b" : "#fff", 3, "26 17.98"),
  ])
    wheel.appendChild(part);
  return wheel;
}

const out = (k: number) => 1 - (1 - k) ** 3;
const settle = (k: number) =>
  k < 0.7 ? out(k / 0.7) * 1.03 : 1.03 - 0.03 * ((k - 0.7) / 0.3);
const still = () =>
  matchMedia("(prefers-reduced-motion: reduce)").matches || document.hidden;

/** The blade seen from its end: the holder above, two edges in the ice, the hollow between them. */
export class BladeStage {
  private blades: Standing[] = [];
  private raf = 0;
  private size = "";
  private readonly svg: SVGSVGElement;
  private readonly watch: ResizeObserver;

  constructor(private readonly el: HTMLElement) {
    this.svg = document.createElementNS(SVG, "svg");
    el.replaceChildren(this.svg);
    this.watch = new ResizeObserver(() => this.refit());
    this.watch.observe(el);
    void document.fonts?.ready.then(() => this.blades.length && this.paint());
  }

  close() {
    cancelAnimationFrame(this.raf);
    this.watch.disconnect();
    this.el.replaceChildren();
    this.blades = [];
  }

  /** One takes the middle, two share the ice. */
  private places(count: number): [number, number][] {
    const usable = this.el.clientWidth;
    const H = this.el.clientHeight;
    this.size = `${usable} ${H}`;
    if (count === 1) {
      const w = Math.min(usable * 0.76, H * 1.7);
      return [[(usable - w) / 2, w]];
    }
    const w = Math.min(usable * 0.42, H * 1.2);
    const gap = usable * 0.055;
    return [
      [usable / 2 - gap / 2 - w, w],
      [usable / 2 + gap / 2, w],
    ];
  }

  private refit() {
    const size = `${this.el.clientWidth} ${this.el.clientHeight}`;
    if (!this.blades.length || size === this.size) return;
    cancelAnimationFrame(this.raf);
    this.clear();
    this.places(this.blades.length).forEach(([x, w], index) => {
      const blade = this.blades[index];
      if (blade)
        Object.assign(blade, {
          x,
          w,
          lift: 0,
          front: 1,
          wear: blade.worn ?? 0,
        });
    });
    this.paint();
  }

  private clear() {
    for (const node of this.el.querySelectorAll(
      `.${PRE}__wheel, .${PRE}__spark`,
    ))
      node.remove();
  }

  private paint() {
    const H = this.el.clientHeight;
    const nodes: SVGPathElement[] = [];
    for (const blade of this.blades) {
      const { x, w, front, from, hollow, kind = "now" } = blade;
      const foot = H + 6 - blade.lift - (kind === "ask" ? 6 : 0);
      const worn = blade.wear * w * 0.026;
      const y = (u: number, clean = false) => {
        const at = (u + 1) / 2 <= front ? hollow : from;
        const edge = Math.max(0, (Math.abs(u) - 0.88) / 0.12);
        return (
          foot -
          (at === FLAT ? 0 : arch(at, u) * w) -
          (clean ? 0 : worn * edge * edge)
        );
      };
      const px = (u: number) => x + ((u + 1) / 2) * w;
      const line = along((u) => [px(u), y(u)]);
      if (kind === "ask") {
        nodes.push(path(`M${x} -2L${line}V-2`, "ask"));
        continue;
      }
      const old = kind === "old";
      if (worn > 1.5 && !old)
        nodes.push(path(`M${along((u) => [px(u), y(u, true)])}`, "gone"));
      const face = Array.from(
        { length: 9 },
        (_, step) => 0.72 + (step / 8) * 0.28,
      )
        .map((u) => `${px(u).toFixed(1)} ${y(u).toFixed(1)}`)
        .join("L");
      nodes.push(
        path(`M${x} -2L${line}V-2Z`, old ? "old" : "now"),
        path(`M${x + w * 0.86} -2L${face}V-2Z`, old ? "oldface" : "face"),
        path(`M${line}`, old ? "oldline" : "line"),
      );
    }
    this.svg.replaceChildren(...nodes);
    for (const blade of this.blades) this.stamp(blade, H);
  }

  private stamp(blade: Standing, H: number) {
    const { stamp, hollow, from, word, w, x } = blade;
    stamp.dataset.kind = blade.kind ?? "now";
    stamp.dataset.paint = stamp.dataset.kind === "now" ? "black" : "accent";
    const text = word ?? hollowSize(hollow);
    const fire = !word && isFire(hollow);
    if (stamp.dataset.is !== `${text}${fire}`) {
      stamp.dataset.is = `${text}${fire}`;
      stamp.replaceChildren(text);
      if (fire) {
        const small = document.createElement("small");
        small.textContent = "FIRE";
        stamp.appendChild(small);
      }
    }
    const deep = Math.max(arch(hollow, 0), arch(from, 0)) * w;
    const room = H - deep - 34;
    const share = this.blades.length > 1 ? 0.72 : 0.8;
    const scale = Math.min(
      (w * share) / (stamp.offsetWidth || 1),
      (word ? Math.min(room, w * 0.56) : room) / (stamp.offsetHeight || 1),
    );
    const left = x + w * 0.46 - (stamp.offsetWidth * scale) / 2;
    const top =
      Math.max(10, (room - stamp.offsetHeight * scale) / 2 + 14) - blade.lift;
    stamp.style.transform = `translate(${left}px, ${top}px) scale(${scale})`;
  }

  private run(ms: number, step: (k: number) => void, end?: () => void) {
    cancelAnimationFrame(this.raf);
    if (!ms || still()) {
      step(1);
      this.paint();
      end?.();
      return;
    }
    let start: number | undefined;
    const tick = (time: number) => {
      start ??= time;
      const k = Math.min(1, (time - start) / ms);
      step(k);
      this.paint();
      if (k < 1) this.raf = requestAnimationFrame(tick);
      else end?.();
    };
    this.raf = requestAnimationFrame(tick);
  }

  /** Puts these blades on the ice. The same hollow is the same blade and slides over; another comes
      down beside it. */
  show(next: BladeView[], ms = 460) {
    this.clear();
    const at = this.places(next.length);
    const drop = this.blades.length ? this.el.clientHeight * 0.9 : 0;
    const free = [...this.blades];
    const same = free.length === next.length;
    const take = (test: (blade: Standing) => boolean) => {
      const index = free.findIndex(test);
      return index < 0 ? undefined : free.splice(index, 1)[0];
    };
    const moves = next.map((view, index) => {
      const [x, w] = at[index] ?? [0, 0];
      const old =
        take((b) => b.hollow === view.hollow) ??
        (same ? take(() => true) : undefined);
      const stamp = old?.stamp ?? document.createElement("span");
      if (!old) {
        stamp.className = `${PRE}__stamp`;
        this.el.appendChild(stamp);
      }
      const wear = view.worn ?? 0;
      const blade: Standing = {
        ...view,
        stamp,
        x: old?.x ?? x,
        w: old?.w ?? w,
        lift: old ? 0 : drop,
        front: 1,
        from: view.hollow,
        wear: old?.wear ?? wear,
      };
      return {
        blade,
        x0: blade.x,
        w0: blade.w,
        lift0: blade.lift,
        wear0: blade.wear,
        x,
        w,
        wear,
      };
    });
    for (const gone of free) gone.stamp.remove();
    this.blades = moves.map((move) => move.blade);
    this.run(ms, (k) => {
      for (const { blade, x0, w0, lift0, wear0, x, w, wear } of moves) {
        const e = lift0 ? settle(k) : out(k);
        blade.x = x0 + (x - x0) * e;
        blade.w = w0 + (w - w0) * e;
        blade.lift = lift0 * (1 - e);
        blade.wear = wear0 + (wear - wear0) * k;
      }
    });
  }

  /** The ring passes under the blade once; the hollow behind it is the new one. */
  grind(index: number, hollow: string) {
    const blade = this.blades[index];
    if (!blade || blade.hollow === hollow) return;
    this.clear();
    Object.assign(blade, { from: blade.hollow, hollow, worn: 0, wear: 0 });
    if (still()) {
      Object.assign(blade, { front: 1, from: hollow });
      this.paint();
      return;
    }
    const wheel = wheelOf(hollow);
    this.el.appendChild(wheel);
    const H = this.el.clientHeight;
    let thrown = 0;
    this.run(
      560,
      (k) => {
        blade.lift = 26 * Math.min(1, k / 0.16, (1 - k) / 0.12);
        blade.front = Math.max(0, Math.min(1, (k - 0.12) / 0.74));
        const x = blade.x + blade.front * blade.w;
        const y =
          H + 6 - blade.lift - arch(hollow, blade.front * 2 - 1) * blade.w;
        wheel.style.transform = `translate(${x}px, ${y}px) rotate(${k * 900}deg)`;
        wheel.style.opacity = String(k > 0.9 ? (1 - k) * 10 : 1);
        if (blade.front > 0 && blade.front < 1 && k * 22 > thrown)
          this.spark(++thrown, x, y, hollow);
      },
      () => {
        Object.assign(blade, { front: 1, from: hollow, lift: 0 });
        wheel.remove();
        this.paint();
      },
    );
  }

  private spark(nth: number, x: number, y: number, hollow: string) {
    const spark = document.createElement("i");
    spark.className = `${PRE}__spark`;
    spark.style.left = `${x - 20}px`;
    spark.style.top = `${y}px`;
    spark.style.background = nth % 3 ? "#fff" : rim(hollow);
    this.el.appendChild(spark);
    const far = 60 + ((nth * 37) % 80);
    const dip = 10 + ((nth * 23) % 44);
    const gone = () => spark.remove();
    spark
      .animate(
        [
          { translate: "0 0", scale: "0.4 1", opacity: 1 },
          {
            translate: `${-far}px ${dip}px`,
            rotate: `${-dip / 3}deg`,
            scale: "1 0.6",
            opacity: 0,
          },
        ],
        { duration: 300, easing: "ease-out", fill: "forwards" },
      )
      .finished.then(gone, gone);
  }
}
