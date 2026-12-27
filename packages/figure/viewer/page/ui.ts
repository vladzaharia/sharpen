// The few controls the page is made of: plain elements, one height, one look.
export type Icon = [string, Record<string, string>][];

type Props = Record<string, unknown>;
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...inside: (Node | string | null | false | undefined)[]) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === false || value === null) continue;
    if (name.startsWith("on")) node.addEventListener(name.slice(2), value as EventListener);
    else if (name === "class") node.className = value as string;
    else if (name in node && !name.startsWith("aria") && name !== "list") (node as unknown as Props)[name] = value;
    else node.setAttribute(name, String(value));
  }
  node.append(...inside.filter((one): one is Node | string => one !== null && one !== false && one !== undefined));
  return node;
}

export function icon(parts: Icon, size = 16) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  for (const [name, value] of Object.entries({ viewBox: "0 0 24 24", width: size, height: size, fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }))
    svg.setAttribute(name, String(value));
  for (const [tag, props] of parts) {
    const one = document.createElementNS(NS, tag);
    for (const [name, value] of Object.entries(props)) one.setAttribute(name, value);
    svg.append(one);
  }
  return svg;
}

export type Control<T> = { node: HTMLElement; set(value: T): void };
export type Option<T extends string> = { value: T; name: string; off?: boolean };

let named = 0;
/** One of a few. `fill`: as wide as its row. */
export function segmented<T extends string>(label: string, options: Option<T>[], value: T, change: (value: T) => void, fill = true): Control<T> {
  const name = `s${named++}`;
  const inputs = options.map((one) =>
    el("input", { type: "radio", name, value: one.value, checked: one.value === value, disabled: one.off, onchange: () => change(one.value) }),
  );
  const node = el(
    "div",
    { class: `segmented${fill ? " fill" : ""}`, role: "radiogroup", "aria-label": label },
    ...options.map((one, i) => el("label", {}, inputs[i] as HTMLInputElement, el("span", {}, one.name))),
  );
  return { node, set: (next) => inputs.forEach((one) => (one.checked = one.value === next)) };
}

/** One of many, as tiles in rows. */
export function tiles<T extends string>(label: string, options: Option<T>[], value: T, change: (value: T) => void) {
  const made = segmented(label, options, value, change);
  made.node.className = "tiles";
  return made;
}

export function select<T extends string>(label: string, options: Option<T>[], value: T, change: (value: T) => void): Control<T> & { fill(options: Option<T>[], value: T): void } {
  const node = el("select", { "aria-label": label, onchange: () => change(node.value as T) });
  const fill = (list: Option<T>[], now: T) => {
    node.replaceChildren(...list.map((one) => el("option", { value: one.value, disabled: one.off, selected: one.value === now }, one.name)));
    node.value = now;
  };
  fill(options, value);
  return { node, fill, set: (next) => (node.value = next) };
}

export function slider(label: string, [from, to, step]: [number, number, number], value: number, input: (value: number) => void): Control<number> & { limits(from: number, to: number): void } {
  const node = el("input", { type: "range", min: from, max: to, step, "aria-label": label });
  const paint = () => {
    const [a, b] = [Number(node.min), Number(node.max)];
    node.style.setProperty("--at", `${(100 * (Number(node.value) - a)) / (b - a || 1)}%`);
  };
  node.addEventListener("input", () => {
    paint();
    input(Number(node.value));
  });
  const set = (next: number) => {
    node.value = String(next);
    paint();
  };
  set(value);
  return {
    node,
    set,
    limits(a, b) {
      node.min = String(a);
      node.max = String(b);
      paint();
    },
  };
}

export function toggle(label: string, value: boolean, change: (value: boolean) => void): Control<boolean> {
  const input = el("input", { type: "checkbox", role: "switch", checked: value, onchange: () => change(input.checked) });
  const node = el("label", { class: "toggle" }, el("span", {}, label), input);
  return { node, set: (next) => (input.checked = next) };
}

export function swatch(label: string, value: string, change: (value: string) => void): Control<string> {
  const input = el("input", { type: "color", value, oninput: () => change(input.value) });
  const node = el("label", { class: "swatch" }, input, el("span", {}, label));
  return { node, set: (next) => (input.value = next) };
}

export function text(label: string, value: string, size: number, change: (value: string) => void, digits = false): Control<string> {
  const input = el("input", { type: "text", value, maxLength: size, inputMode: digits ? "numeric" : "text", autocomplete: "off", spellcheck: false, oninput: () => {
    if (digits) input.value = input.value.replace(/\D/g, "");
    change(input.value);
  } });
  const node = el("label", { class: "field" }, el("span", {}, label), input);
  return { node, set: (next) => (input.value = next) };
}

export function button(label: string, click: () => void, { sign, only = false, kind = "" }: { sign?: Icon; only?: boolean; kind?: string } = {}) {
  return el(
    "button",
    { type: "button", class: `button ${only ? "only" : ""} ${kind}`, onclick: click, "aria-label": only ? label : undefined, title: only ? label : undefined },
    sign && icon(sign),
    !only && el("span", {}, label),
  );
}

/** A name and what belongs to it, in the panel. */
export const section = (title: string | null, ...inside: (Node | null | false)[]) =>
  el("section", {}, title && el("h2", {}, title), ...inside);
export const row = (...inside: (Node | null | false)[]) => el("div", { class: "row" }, ...inside);

/** "1:07.4" */
export const clock = (t: number) => {
  const s = Math.max(0, t);
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
};
