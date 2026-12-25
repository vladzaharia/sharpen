// Runs the page's own script on stand-ins for the browser, and prints what it sent and what is on the canvas.
import { readFileSync } from "node:fs";
import { runInThisContext } from "node:vm";

const [, , page, pressed] = process.argv;
const SIZE = [100, 50];
const nothing = () => {};
const drawn = [];
const pen = new Proxy(
  {},
  {
    get: (_, name) =>
      name === "drawImage"
        ? (image) => drawn.push(image.id)
        : name === "fillRect"
          ? (_x, _y, w) => {
              if (w === SIZE[0]) drawn.length = 0;
            }
          : nothing,
    set: () => true,
  },
);
function element() {
  const heard = {};
  const one = {
    children: [],
    style: {},
    classList: { toggle: nothing },
    clientWidth: SIZE[0],
    clientHeight: SIZE[1],
    hidden: false,
    disabled: false,
    append: (...more) => one.children.push(...more),
    replaceChildren: (...more) => (one.children = more),
    addEventListener: (name, act) => (heard[name] = act),
    fire: (name, event) =>
      heard[name]?.({
        preventDefault: nothing,
        button: 0,
        target: one,
        ...event,
      }),
    click: () => one.disabled || heard.click?.({}),
    setAttribute: nothing,
    setPointerCapture: nothing,
    querySelector: () => null,
    closest: () => null,
    focus: nothing,
    blur: nothing,
    getContext: () => pen,
  };
  return one;
}
const found = {};
const page_ = element();
globalThis.document = Object.assign(page_, {
  getElementById: (id) => (found[id] ??= element()),
  createElement: element,
  hidden: false,
});
globalThis.location = { search: "?code=c" };
globalThis.devicePixelRatio = 1;
globalThis.ResizeObserver = class {
  observe() {}
};
globalThis.createImageBitmap = async (blob) => {
  if (blob === "bad") throw new Error("unreadable");
  return { id: blob, width: SIZE[0], height: SIZE[1], close: nothing };
};
const items = ["good", "bad", "last"].map((id) => ({
  id,
  practice: false,
  ask: { pictures: [{ id, size: SIZE }] },
}));
const sent = [];
globalThis.fetch = async (path, { body } = {}) => {
  const asked = new URL(path, "http://page");
  const give = (value) => ({
    ok: true,
    json: async () => value,
    blob: async () => value,
  });
  if (asked.pathname === "/picture") return give(asked.searchParams.get("id"));
  if (asked.pathname === "/left") return give({ dots: 3 });
  if (asked.pathname === "/next")
    return give({
      left: items.length - sent.length,
      item: items[sent.length] ?? null,
    });
  const { item, value } = JSON.parse(body);
  sent.push([item, value]);
  return give({});
};
const settle = () => new Promise((done) => setTimeout(done, 5));

found.by = Object.assign(element(), { value: "AB" });
found.work = Object.assign(element(), { hidden: true });
found.done = Object.assign(element(), { hidden: true });
runInThisContext(
  readFileSync(page, "utf8").match(/<script[^>]*>([\s\S]*)<\/script>/)[1],
);
await settle();
const steps = [];
for (const key of JSON.parse(pressed)) {
  if (key === "click")
    for (const name of ["pointerdown", "pointerup"])
      found.film.fire(name, { offsetX: 40, offsetY: 20 });
  else page_.fire("keydown", { key });
  await settle();
  steps.push({ sent: sent.length, drawn: [...drawn] });
}
console.log(JSON.stringify({ sent, steps }));
