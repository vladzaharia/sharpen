/** Where flags stand so that no word hides another, a locker room or the way in. */

type Seat = { x: number; y: number; w: number; h: number; pin: HTMLElement };
const all = (root: Element, selector: string) => [
  ...root.querySelectorAll<HTMLElement>(selector),
];
const FLAGS = ".rinks-plan__pin:not([data-kind=room], [data-kind=rink])";
const ROOMS = ".rinks-plan__pin[data-kind=rooms]";
const EDGE = 16;
const px = (value: string) => Number.parseFloat(value) || 0;
const seat = (pin: HTMLElement): Seat => ({
  x: pin.offsetLeft,
  y: pin.offsetTop,
  w: pin.offsetWidth,
  h: pin.offsetHeight,
  pin,
});
const over = (a: Omit<Seat, "pin">, b: Omit<Seat, "pin">) =>
  Math.abs(a.x - b.x) < (a.w + b.w) / 2 - 1 &&
  Math.abs(a.y - b.y) < (a.h + b.h) / 2 - 1;

/** The flags that are seen: the sign for all rooms only where it stands for them. */
const flagsOf = (map: HTMLElement) =>
  all(map, FLAGS).filter(
    (pin) => "together" in map.dataset || !pin.matches(ROOMS),
  );

type Window = { box: HTMLElement; view: HTMLElement; map: HTMLElement };

/** Flags of a drawing that is fitted to its window are pulled in from the edge. */
export function settle(at: Window, scale: number, fitted: boolean) {
  for (const pin of all(at.map, FLAGS)) {
    pin.style.margin = "";
    delete pin.dataset.short;
  }
  number(at.map);
  if (fitted) pullIn(at);
  makeRoom(at, scale, fitted);
}

/** Every room of a plan has its number, narrower where that makes them all fit. Where it does
 * not, one sign stands for all of them until the plan comes closer. */
function number(map: HTMLElement) {
  delete map.dataset.narrow;
  delete map.dataset.together;
  if (!crowd(map)) return;
  map.dataset.narrow = "";
  if (crowd(map) && map.querySelector(ROOMS)) map.dataset.together = "";
}

/** Marks the numbers that would run into another, and says whether there are any. */
function crowd(map: HTMLElement) {
  const rooms = all(map, ".rinks-plan__pin[data-kind=room]");
  for (const room of rooms) delete room.dataset.crowded;
  let found = false;
  const chosen = (room: HTMLElement) =>
    Number(room.matches("[data-lit], [data-picked], [aria-pressed=true]"));
  const kept: DOMRect[] = [];
  const words = document.createRange();
  for (const room of rooms.sort((a, b) => chosen(b) - chosen(a))) {
    words.selectNodeContents(room);
    const own = words.getBoundingClientRect();
    if (!chosen(room) && kept.some((word) => meets(own, word, -2))) {
      room.dataset.crowded = "";
      found = true;
    } else kept.push(own);
  }
  return found;
}

/** The name of a door at the edge stands on its inner side, so the door is seen. */
function pull(pin: HTMLElement, { box, view, map }: Window) {
  const x =
    map.offsetLeft + pin.offsetLeft - pin.offsetWidth / 2 - view.scrollLeft;
  const by =
    x < EDGE
      ? EDGE - x
      : Math.min(0, box.clientWidth - EDGE - x - pin.offsetWidth);
  const stop = map.querySelector(".rinks-plan__stop")?.getBoundingClientRect();
  if (pin.dataset.kind !== "door" || !stop) return by;
  const own = pin.getBoundingClientRect();
  if (Math.abs(stop.y - own.y) > 60) return by;
  const frame = box.getBoundingClientRect();
  const far = (stop.x - frame.x) / frame.width;
  if (far > 0.7 && own.right > stop.left - 2)
    return Math.min(by, stop.left - 2 - own.right);
  if (far < 0.3 && own.left < stop.right + 2)
    return Math.max(by, stop.right + 2 - own.left);
  return by;
}

function pullIn(at: Window) {
  const flags = all(at.map, ".rinks-plan__pin:has(> span)").filter(
    (pin) => !pin.dataset.anchor,
  );
  const others = flagsOf(at.map);
  const moves = flags.map((pin) => pull(pin, at));
  for (const [i, pin] of flags.entries()) {
    const by = moves[i];
    if (!by) continue;
    const own = { ...seat(pin), x: pin.offsetLeft + by };
    let up = 0;
    for (const other of others) {
      if (other === pin) continue;
      const its = seat(other);
      if (!over(own, its)) continue;
      const clear = (own.h + its.h) / 2 + 2;
      up =
        own.y < its.y
          ? Math.min(up, its.y - own.y - clear)
          : Math.max(up, its.y - own.y + clear);
    }
    pin.style.margin = `${up}px 0 0 ${by}px`;
  }
}

const nudge = (flag: Seat, side: "marginLeft" | "marginTop", by: number) => {
  flag.pin.style[side] = `${px(flag.pin.style[side]) + by}px`;
  if (side === "marginLeft") flag.x += by;
  else flag.y += by;
};

function pointsOf(way: SVGPathElement | null, scale: number) {
  const matrix = way?.getCTM();
  if (!way || !matrix) return [];
  const long = way.getTotalLength();
  const count = Math.max(2, Math.ceil((long * scale) / 5));
  return Array.from({ length: count + 1 }, (_, i) => {
    const { x, y } = way.getPointAtLength((long * i) / count);
    return new DOMPoint(x, y).matrixTransform(matrix);
  });
}

const meets = (a: DOMRect, b: DOMRect, by = 0) =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > by &&
  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > by;

/** Where flags crowd each other or lie on the way in, one with a sign keeps it and drops its
 * word. Coming closer brings the words back. */
function makeRoom({ map, box }: Window, scale: number, fitted: boolean) {
  const together = "together" in map.dataset;
  const pins = flagsOf(map);
  const list = pins.map(seat);
  const low = Math.max(28, 46 * scale);
  // What a word may not lie on: a locker room, and the name on the ice.
  const rooms = [
    ...all(map, together ? ROOMS : ".rinks-plan__pin[data-kind=room]").map(
      seat,
    ),
    ...all(map, ".rinks-plan__pin[data-kind=rink]").map((pin) => {
      const name = pin.querySelector<HTMLElement>("b");
      return {
        ...seat(pin),
        w: name?.offsetWidth ?? 0,
        h: name?.offsetHeight ?? 0,
      };
    }),
  ];
  // From upstairs the ice below is named in the drawing itself.
  const ice = [...map.querySelectorAll(".rinks-plan__art text")]
    .filter((text) => /^Rink\b/.test(text.textContent.trim()))
    .map((text) => text.getBoundingClientRect());
  const way = pointsOf(
    map.querySelector<SVGPathElement>(".rinks-plan__way"),
    scale,
  );
  for (const flag of [...list].sort((a, b) => b.w - a.w)) {
    const { pin } = flag;
    if (!pin.querySelector(":scope > span") || pin.matches(ROOMS)) continue;
    if (!pin.querySelector(":scope > :is(svg, b)")) {
      const other = list.find((its) => its !== flag && over(flag, its));
      if (other)
        nudge(
          flag,
          "marginLeft",
          Math.sign(flag.x - other.x || 1) * ((flag.w + other.w) / 2 + 3) -
            (flag.x - other.x),
        );
      continue;
    }
    const crossed = way.some((point) => {
      const dx = Math.abs(point.x - flag.x);
      const dy = Math.abs(point.y - flag.y);
      const word = dx < flag.w / 2 && dy < flag.h / 2;
      const sign = dx < low / 2 + 1 && dy < low / 2 + 1;
      return word && (Boolean(pin.style.marginLeft) || !sign);
    });
    if (
      !crossed &&
      !rooms.some((room) => over(flag, room)) &&
      !ice.some((name) => meets(pin.getBoundingClientRect(), name)) &&
      !list.some((its) => its !== flag && over(flag, its))
    )
      continue;
    pin.dataset.short = "";
    pin.style.margin = "";
    Object.assign(flag, { ...seat(pin), w: low, h: low });
  }
  apart(pins.map(seat));
  const buttons = fitted ? buttonsOf(box) : [];
  const top = box.getBoundingClientRect().top + 4;
  for (const pin of pins) {
    const above = top - pin.getBoundingClientRect().top;
    // A door at the upper edge of a low plan keeps its whole sign.
    if (fitted && above > 0)
      pin.style.marginTop = `${px(pin.style.marginTop) + above}px`;
    besideButtons(pin, buttons);
  }
  clearWords(map, box, pins, way, buttons);
}

const buttonsOf = (box: HTMLElement) =>
  all(box, ".rinks-plan__zoom > button")
    .filter((button) => getComputedStyle(button).visibility !== "hidden")
    .map((button) => button.getBoundingClientRect());

/** No sign stands half under a button of the plan: it moves out beside it, or above. */
function besideButtons(pin: HTMLElement, buttons: DOMRect[]) {
  const own = pin.getBoundingClientRect();
  const hit = buttons.filter((button) => meets(own, button, -2));
  if (!hit.length) return;
  const right = Math.max(...hit.map((button) => button.right)) + 4 - own.left;
  const up = own.bottom + 4 - Math.min(...hit.map((button) => button.top));
  if (right <= up || right <= 30)
    pin.style.marginLeft = `${px(pin.style.marginLeft) + right}px`;
  else pin.style.marginTop = `${px(pin.style.marginTop) - up}px`;
}

/** Two signs never lie on each other: the one that is not chosen moves off, the shorter way. */
function apart(signs: Seat[]) {
  const free = ({ pin }: Seat) => !pin.matches("[data-lit], [data-picked]");
  for (let round = 0; round < 3; round++)
    for (const a of signs)
      for (const b of signs) {
        if (a === b || !over(a, b)) continue;
        const moved = free(a) ? a : b;
        const other = moved === a ? b : a;
        const dx = (a.w + b.w) / 2 + 3 - Math.abs(a.x - b.x);
        const dy = (a.h + b.h) / 2 + 3 - Math.abs(a.y - b.y);
        // That far off it would name another place.
        if (dx > 30 && dy > 30) continue;
        if (dy <= dx)
          nudge(moved, "marginTop", dy * Math.sign(moved.y - other.y || 1));
        else nudge(moved, "marginLeft", dx * Math.sign(moved.x - other.x || 1));
      }
}

/** A word drawn on the floor gives way to the flag, the button or the ice that lies on it. */
function clearWords(
  map: HTMLElement,
  box: HTMLElement,
  pins: HTMLElement[],
  way: DOMPoint[],
  buttons: DOMRect[],
) {
  const rects = (items: Iterable<Element>) =>
    [...items].map((item) => item.getBoundingClientRect());
  const flags = [
    ...rects([...pins, ...box.querySelectorAll(".rinks-plan__credit > *")]),
    ...buttons,
    ...rects(all(map, ".rinks-plan__pin[data-kind=rink]")),
  ];
  const arms = rects(
    map.querySelectorAll(".rinks-plan__lead[data-on] .rinks-plan__lead-line"),
  );
  const house = map
    .querySelector(".rinks-plan__house")
    ?.getBoundingClientRect();
  const home = map.getBoundingClientRect();
  for (const word of map.querySelectorAll<SVGTextElement>(
    ".rinks-plan__art text, .rinks-plan__own, .rinks-plan__street",
  )) {
    const own = word.getBoundingClientRect();
    const outside =
      word.matches(".rinks-plan__own") &&
      house &&
      (own.left < house.left ||
        own.right > house.right ||
        arms.some((arm) => meets(arm, own)));
    const onWay =
      word.matches(".rinks-plan__street") &&
      way.some(
        ({ x, y }) =>
          x + home.left > own.left &&
          x + home.left < own.right &&
          y + home.top > own.top &&
          y + home.top < own.bottom,
      );
    word.style.visibility =
      outside || onWay || flags.some((flag) => meets(own, flag, 3))
        ? "hidden"
        : "";
  }
}
