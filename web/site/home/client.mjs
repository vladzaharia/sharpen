// The page stands without this script. It lets you press the demos, plays the
// scenes and folds the long parts on a phone. Everything here is about the Ice
// Owls, a made-up team, and nothing is sent.
import { celly } from "../../../packages/ui/src/celly.ts";
import { feel, feelThrough } from "../../../packages/ui/src/feel.ts";
import { ICE_OWLS, player, SUB_GOALIES } from "../../../src/review/cast.ts";
import { ask, enlarge, light, roll, signal, slab, tell } from "./controls.mjs";
import { $, $$, move, node, root, say, still } from "./dom.mjs";
import { grinder, LIFT } from "./grind.mjs";
import { digits, emoji, glyph, icon, sweater } from "./parts.mjs";
import { rink } from "./rink.mjs";
import { loud, scene, settle } from "./scene.mjs";

const DUNLOP = player(ICE_OWLS, "Dunlop").name;
const HOLLANDER = player(ICE_OWLS, "Hollander").name;
const SHORESY = player(ICE_OWLS, "Shoresy").name;
const MOREAU = player(ICE_OWLS, "Moreau").name;
const GERMAINE = player(ICE_OWLS, "Germaine").name;
const JONESY = player(ICE_OWLS, "Jonesy").name;
const DOLO = player(ICE_OWLS, "Dolo").name;
const HITCH = player(ICE_OWLS, "Hitch").name;
const REED = player(ICE_OWLS, "Reed").name;
const CONWAY = player(ICE_OWLS, "Conway").name;
const BRADEN = player(ICE_OWLS, "Braden").name;
const GOLDBERG = player(ICE_OWLS, "Goldberg").name;
const { name: GAFFNEY, number: SUB_NUMBER } = player(SUB_GOALIES, "Gaffney");

const OWLS = ["#7fd6f7", "#f3f7f8", "#12304f"];
const TOUCH = {
  tick: 8,
  light: 16,
  success: [14, 60, 28],
  failure: [40, 60, 40],
  time: [140, 90, 140],
};
feelThrough((kind) => navigator.vibrate?.(TOUCH[kind]));
signal();

// What an app does: on a phone the headings stand alone and open one by one.
const phone = matchMedia("(max-width: 767px)");
const fold = () => {
  for (const part of $$(".points > *")) {
    if (phone.matches === part.matches("details")) continue;
    const next = document.createElement(phone.matches ? "details" : "div");
    const heading = $("h3", part);
    if (phone.matches) {
      const summary = document.createElement("summary");
      summary.append(heading);
      next.append(summary);
    } else next.append(heading);
    next.append($("p", part));
    part.replaceWith(next);
  }
};
fold();
phone.addEventListener("change", fold);

/* ---------- the bench ---------- */
const hooks = $$(".h-hook", $("#hangers"));
const hook = $(".h-hook--lu");
const ticks = $$("#count .ticks i");
const number = $("#count .roll");
const count = (n) => {
  roll(number, String(n));
  ticks.forEach((tick, i) => {
    tick.classList.toggle("on", i < n);
  });
};
const answers = $$(".slab[data-lu]").map((element) =>
  slab(element, (value) => answer(value)),
);
let lu;
function answer(value, by = "press") {
  const was = lu;
  lu = value;
  for (const pick of answers) pick(value);
  root.dataset.lu = value ?? "";
  const skaters = value === "in" ? 11 : 10;
  count(skaters);
  say(
    "count-said",
    value
      ? `${CONWAY} is ${value === "maybe" ? "a maybe" : value}. ${skaters} skaters and 1 goalie.`
      : "",
  );
  if (by === "press") {
    bench.yield();
    // The card has the answer too, unless its week has still to begin.
    if (week.seen && week.state !== "over") week.finish();
    if (value === "in" && was !== "in") {
      move(
        $(".is-cloth", hook),
        [
          { translate: "0 60%", rotate: "7deg", opacity: 0 },
          { translate: "0 -4%", rotate: "-5deg", opacity: 1, offset: 0.5 },
          { translate: "0 0", rotate: "2.4deg", offset: 0.76 },
          { translate: "0 0", rotate: "0deg" },
        ],
        { duration: 760 },
      );
      if (!still() && hook.getBoundingClientRect().bottom > 60)
        setTimeout(
          () => lu === "in" && celly(hook, { kind: "here", colors: OWLS }),
          260,
        );
    }
  }
  if (day === 7) day = 6;
  card();
}

/* ---------- the week, and the card on each day ---------- */
/** Who answered on which day. */
const CENTERS = [
  [HOLLANDER, 0],
  [GERMAINE, 1],
];
const WINGS = [
  [DUNLOP, 1],
  [MOREAU, 2],
  [SHORESY, 3],
  [JONESY, 5],
];
const DEFENSE = [
  [DOLO, 0],
  [HITCH, 1],
  [REED, 3],
  [BRADEN, 6],
];
const names = (list, on) =>
  list.filter(([, day]) => day <= on).map(([name]) => name);
const skatersOn = (on) => names([...CENTERS, ...WINGS, ...DEFENSE], on).length;
let day = 6;
let playing = false;
const days = $("#days");
/** "Thu Dec 31", as the page came with it. */
const DAYS = $$("[data-day]", days).map(
  (button) => button.getAttribute("aria-label").split(". ")[0],
);
const post = $("#card");

const list = (rows) =>
  `<ul class="discord__lines">${rows
    .map(
      ([art, words, tone]) =>
        `<li${tone ? ` class="${tone}"` : ""}>${art === "hockey-stick" ? icon(art) : emoji(art)}<span>${words}</span></li>`,
    )
    .join("")}</ul>`;
const group = (art, word, people) =>
  people.length ? [[art, `${word} <b>${people.join(", ")}</b>`]] : [];

function replies() {
  const known = day >= 6;
  const isIn = known && lu === "in";
  // Jonesy is a maybe for two days, Conway only once everybody else has answered.
  const maybe =
    day >= 3 && day < 5 ? [JONESY] : known && lu === "maybe" ? [CONWAY] : [];
  const out = known && lu === "out" ? 1 : 0;
  const total = skatersOn(day) + (isIn ? 1 : 0);
  return [
    [
      "answer_in",
      `<b>Skaters ${total} of 12</b>${day >= 1 ? ", 1 goalie" : ""}`,
      "is-in",
    ],
    ...(day >= 1 ? group("pos_g", "Goalie", [GOLDBERG]) : []),
    ...group("pos_c", "Centers", names(CENTERS, day)),
    ...group("hockey-stick", "Wings", names(WINGS, day)),
    ...group("pos_d", "Defense", [
      ...names(DEFENSE, day),
      ...(isIn ? [CONWAY] : []),
    ]),
    [
      "people",
      `${out ? "Out 1, no" : maybe.length ? `Maybe <b>${maybe}</b>, no` : "No"} reply ${12 - total - maybe.length - out}`,
    ],
  ];
}
const lineup = () => [
  ["lineup_published", `Line 1 <b>${DUNLOP}, ${HOLLANDER}, ${SHORESY}</b>`],
  ["lineup_published", `Line 2 <b>${MOREAU}, ${GERMAINE}, ${JONESY}</b>`],
  ["pos_d", `Pair 1 <b>${DOLO}, ${HITCH}</b>`],
  ["pos_d", `Pair 2 <b>${REED}, ${lu === "in" ? CONWAY : BRADEN}</b>`],
  ["pos_g", `Goal <b>${GOLDBERG}</b>`],
  ...(lu === "in" ? [["roster_spare", `Spare <b>${BRADEN}</b>`]] : []),
];
function card() {
  $("h3", post).textContent =
    day === 7 ? "Lines for Northshore" : "Ice Owls vs Northshore";
  $$(".discord__lines", post)[1].outerHTML = list(
    day === 7 ? lineup() : replies(),
  );
  for (const button of $$("[data-reply]", post))
    button.setAttribute("aria-pressed", String(button.dataset.reply === lu));
  $$("[data-day]", days).forEach((button, i) => {
    const n = skatersOn(i) + (i >= 6 && lu === "in" ? 1 : 0);
    button.setAttribute("aria-pressed", String(i === day));
    button.setAttribute(
      "aria-label",
      `${DAYS[i]}. ${i === 7 ? "The lines are out" : `${n} skaters in`}`,
    );
    button.style.setProperty("--v", n / 12);
    if (i < 7) $("b", button).textContent = n;
    button.classList.toggle("is-ahead", playing && i > day);
  });
}
days.addEventListener("click", (event) => {
  const to = event.target.closest("[data-day]")?.dataset.day;
  if (to === undefined) return;
  week.yield();
  if (+to === day) return;
  day = +to;
  card();
  feel("tick");
  move($(".discord__box", post), [{ opacity: 0.35 }, { opacity: 1 }], {
    duration: 200,
  });
});
post.addEventListener("click", (event) => {
  const button = event.target.closest("[data-reply]");
  if (!button) return;
  week.yield();
  if (day < 6) day = 6;
  answer(button.dataset.reply, "card");
  feel("tick");
});

/* ---------- scenes ---------- */
const bench = scene("bench", {
  reset() {
    answer(undefined, "scene");
    for (const element of hooks) element.classList.add("is-off");
    count(0);
  },
  end() {
    for (const element of hooks) element.classList.remove("is-off");
    count(lu === "in" ? 11 : 10);
  },
  at: hooks.map((element, i) => [
    180 + i * 130,
    () => {
      element.classList.remove("is-off");
      move(
        $(element === hook ? ".is-outline" : ".is-cloth", element),
        [
          { translate: "160px -14px", rotate: "-13deg", opacity: 0 },
          { translate: "0 0", rotate: "9deg", opacity: 1, offset: 0.42 },
          { rotate: "-5deg", offset: 0.66 },
          { rotate: "2deg", offset: 0.84 },
          { rotate: "0deg" },
        ],
        { duration: 900 },
      );
      // Conway has not answered, and Goldberg is the goalie.
      count(
        hooks
          .slice(0, i + 1)
          .filter(({ dataset }) => dataset.n !== "96" && dataset.n !== "33")
          .length,
      );
    },
  ]),
});
const week = scene("week", {
  reset() {
    playing = true;
    day = 0;
    card();
  },
  end() {
    playing = false;
    day = 6;
    card();
  },
  at: [1, 2, 3, 4, 5, 6].map((to) => [
    900 + to * 720,
    () => {
      day = to;
      playing = to < 6;
      card();
    },
  ]),
});
const note = $(".pocket__note");
const tay = slab($("[data-tay]"), () => {});
scene("phone", {
  reset() {
    note.style.opacity = 0;
    tay("maybe");
  },
  end() {
    note.style.opacity = "";
    tay("in");
  },
  at: [
    [
      700,
      () => {
        note.style.opacity = "";
        move(
          note,
          [
            { translate: "0 -120%", opacity: 0 },
            { translate: "0 0", opacity: 1 },
          ],
          { duration: 480, easing: "cubic-bezier(.22,1.1,.36,1)" },
        );
      },
    ],
    [2500, () => tay("in")],
  ],
});
const night = $(".night");
const nightClock = $("#night-clock");
const hour = (minutes) => {
  const h = Math.floor(minutes / 60) % 24;
  const value = `${h % 12 || 12}:${String(minutes % 60).padStart(2, "0")}`;
  const suffix = h < 12 ? "AM" : "PM";
  nightClock.setAttribute("aria-label", `${value} ${suffix}`);
  $("span", nightClock).innerHTML = digits(value);
  $("small", nightClock).textContent = suffix;
  night.style.setProperty("--at", Math.max(0.01, (minutes - 1320) / 600));
  // Quiet until 8 in the morning.
  if (minutes < 1920) night.dataset.held = "";
  else delete night.dataset.held;
};
scene("bin", {
  reset: () => hour(1325),
  end: () => hour(1920),
  at: [1410, 1500, 1590, 1680, 1770, 1860, 1920].map((minutes, i) => [
    1620 + i * 420,
    () => hour(minutes),
  ]),
});
const plan = $("#plan");
scene("locker", {
  reset() {
    for (const route of $$(".floor-route", plan))
      route.replaceWith(route.cloneNode(true));
  },
  at: [[2600, () => {}]],
});
const board = $(".h-moved__board");
scene("board", {
  reset() {
    board.dataset.step = 0;
  },
  end() {
    delete board.dataset.step;
  },
  at: [
    [900, () => (board.dataset.step = 1)],
    [1600, () => (board.dataset.step = 2)],
    [2700, () => delete board.dataset.step],
  ],
});
const zam = $("#zam");
const drive = (share) =>
  zam.style.setProperty("--go", 0.7 * Math.min(1, 1 - (1 - share) ** 2));
scene("zam", {
  reset: () => drive(0),
  end: () => drive(1),
  tick: (ms) => drive(ms / 3600),
  long: 3600,
});
const four = $("#four");
scene("setup", {
  reset() {
    four.dataset.step = 0;
  },
  end() {
    delete four.dataset.step;
  },
  at: [1, 2, 3, 4].map((step) => [
    step * 700 - 300,
    () => {
      if (step === 4) delete four.dataset.step;
      else four.dataset.step = step;
    },
  ]),
});
const faceoff = rink($("#faceoff-ice"), "faceoff");
scene("faceoff", {
  long: faceoff.long,
  reset: () => faceoff.draw(0),
  end: () => faceoff.draw(faceoff.long),
  tick: faceoff.draw,
  at: [
    [
      faceoff.goal,
      () => celly($(".h-rink__lamp"), { kind: "goal", colors: OWLS }),
    ],
  ],
});
/* ---------- the way to a server's manager ---------- */
const setup = $("#setup-link").href;
for (const button of $$("[data-send]"))
  button.addEventListener("click", async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: "Set up Sharpen", url: setup });
        return;
      } catch (error) {
        if (error.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(setup);
      tell("Link copied");
    } catch {
      location.assign(setup);
    }
  });

/* ---------- the way to the locker room ---------- */
const chip = $(".floor-chip", plan);
plan.addEventListener("click", (event) => {
  const pin = event.target.closest(".floor-pin");
  if (!pin) return;
  const again = pin.getAttribute("aria-pressed") === "true";
  for (const other of $$(".floor-pin", plan))
    other.setAttribute(
      "aria-pressed",
      String(!again && other.dataset.place === pin.dataset.place),
    );
  chip.textContent = "";
  if (again) return;
  const [name, hint] = pin.getAttribute("aria-label").split(" · ");
  chip.innerHTML = `<b>${name}</b>${hint ? `<span>${hint}</span>` : ""}`;
  for (const side of ["--x", "--y", "--w", "--h"])
    chip.style.setProperty(side, pin.style.getPropertyValue(side) || "0%");
  chip.toggleAttribute("data-below", pin.offsetTop - pin.offsetHeight / 2 < 66);
});

/* ---------- the apps, as they are ---------- */
for (const box of $$("[data-shots]")) {
  const shots = $$(".h-shot", box);
  const bar = $(".slab", box);
  const title = $("[data-large]", box)
    .getAttribute("aria-label")
    .replace("Enlarge ", "");
  let on = 0;
  const show = (i) => {
    on = i;
    shots.forEach((shot, k) => {
      const back = (k - i + shots.length) % shots.length;
      shot.dataset.at = [0, 1, -1][back];
      shot.tabIndex = back ? -1 : 0;
      shot.setAttribute("aria-hidden", String(!!back));
    });
  };
  const pick = slab(bar, (value) => show(+value));
  const choose = (i) => {
    show(i);
    pick(String(i));
  };
  const large = () =>
    enlarge(
      title,
      shots.map((shot, i) => {
        const image = $("img", shot);
        const small = $("source", shot);
        return {
          name: $$("button", bar)[i].textContent,
          src:
            small && phone.matches ? small.srcset : image.getAttribute("src"),
          alt: image.alt,
          width: (small && phone.matches ? small : image).getAttribute("width"),
          height: (small && phone.matches ? small : image).getAttribute(
            "height",
          ),
        };
      }),
      on,
      choose,
    );
  $("[data-large]", box).addEventListener("click", large);
  shots.forEach((shot, i) => {
    const image = $("img", shot);
    const lost = () => shot.classList.add("is-lost");
    shot.addEventListener("click", () => (i === on ? large() : choose(i)));
    image.addEventListener("error", lost);
    image.addEventListener("load", () => shot.classList.remove("is-lost"));
    // It may have failed before this script came.
    if (image.complete && image.currentSrc && !image.naturalWidth) lost();
  });
}

/* ---------- team week ---------- */
const at = (place) => [icon("map-pin"), place];
const PLANS = [
  {
    time: "9:30\u00a0PM",
    what: "Northshore",
    facts: [at("Iceplex Rink 2"), [icon("shirt"), "Dark jersey"]],
    jobs: true,
  },
  {
    time: "9:45\u00a0PM",
    what: "Drop-in",
    facts: [at("Iceplex Rink 2"), [glyph("goalie-mask"), "1 goalie spot"]],
    open: true,
  },
  {
    time: "12:30\u00a0PM",
    what: "Stick and Puck",
    facts: [
      at("Iceplex Rink 3"),
      [icon("ice-skate"), "Skates at 11:40\u00a0AM"],
    ],
    open: true,
  },
  undefined,
  {
    time: "7:00\u00a0PM",
    what: "Team dinner",
    facts: [at("32 Bar and Grill"), [icon("users"), "9 going"]],
  },
  {
    time: "8:15\u00a0PM",
    what: "Practice",
    facts: [at("Iceplex Rink 3"), [icon("users"), "10 in"]],
  },
  {
    time: "9:00\u00a0PM",
    what: "Fog Hawks",
    facts: [at("Iceplex Rink 1"), [icon("shirt"), "Light jersey"]],
  },
];
const seven = $("#seven");
const detail = $("#plan-detail");
const going = new Map();
let water = false;
const jobs = () =>
  `<ul class="jobs"><li>${glyph("puck")}Pucks <b>${DOLO}</b></li><li>${icon("beer")}Beer <b>${MOREAU}</b></li><li>${icon("glass-water")}Water ${water ? `<b data-taken tabindex="-1">${CONWAY}</b>` : '<button class="btn demo" type="button" data-water>Take it</button>'}</li></ul>`;
const spots = (what) =>
  `<div class="slab demo" role="group" aria-label="Going to ${what} as" style="--n:2"><span class="slab__thumb" aria-hidden="true"><i></i></span><button type="button" data-value="skater">Skater</button><button type="button" data-value="goalie">Goalie</button></div>`;
function show(i) {
  const { time, what, facts, jobs: shared, open } = PLANS[i];
  const { date } = $(`[data-plan="${i}"]`, seven).dataset;
  for (const button of $$("[data-plan]", seven))
    button.setAttribute("aria-pressed", String(+button.dataset.plan === i));
  detail.innerHTML = `<p class="plans__what"><b>${what}</b><span>${date}, ${time}</span></p><ul class="facts">${facts.map(([art, words]) => `<li>${art}${words}</li>`).join("")}</ul>${shared ? jobs() : open ? spots(what) : ""}`;
  if (!open) return;
  const pick = slab($(".slab", detail), (as) => {
    const was = going.get(i);
    going.set(i, as);
    tell(`Going as a ${as}`, () => {
      going.set(i, was);
      if (pick.element.isConnected) pick(was);
    });
  });
  pick.element = $(".slab", detail);
  pick(going.get(i));
}
seven.addEventListener("click", (event) => {
  const button = event.target.closest("[data-plan]");
  if (!button) return;
  show(+button.dataset.plan);
  feel("tick");
  move(
    detail,
    [
      { translate: "14px 0", opacity: 0 },
      { translate: "0 0", opacity: 1 },
    ],
    { duration: 220 },
  );
});
detail.addEventListener("click", (event) => {
  if (!event.target.closest("[data-water]")) return;
  const take = (taken) => {
    water = taken;
    show(0);
    $("[data-taken], [data-water]", detail).focus({ preventScroll: true });
  };
  take(true);
  tell(`Water is on ${CONWAY}`, () => take(false));
});

/* ---------- where Conway plays ---------- */
const PLACE = { C: "Center", W: "Wing", D: "Defense", G: "Goalie" };
const STAND = { C: [50, 24], W: [22, 31], D: [69, 60], G: [50, 82] };
const RANKS = ["1st", "2nd", "3rd"];
let ranks = { D: 1, W: 2, C: 3 };
let inGoal = false;
const man = $("#lu-man");
function stand() {
  const order = inGoal
    ? [["G", 0]]
    : Object.entries(ranks)
        .filter(([, rank]) => rank)
        .sort(([, a], [, b]) => a - b);
  $("#ranks").innerHTML = order
    .map(
      ([place, rank]) =>
        `<li><b>${PLACE[place]}</b>${rank ? `<span>${RANKS[rank - 1]}</span>` : ""}</li>`,
    )
    .join("");
  const [x, y] = STAND[order[0][0]];
  const was = man.getBoundingClientRect();
  man.style.setProperty("--x", x);
  man.style.setProperty("--y", y);
  const now = man.getBoundingClientRect();
  if (was.left !== now.left || was.top !== now.top)
    move(
      man,
      [
        {
          translate: `calc(-50% + ${was.left - now.left}px) calc(-50% + ${was.top - now.top}px)`,
          rotate: was.left > now.left ? "9deg" : "-9deg",
        },
        { translate: "-50% -50%", rotate: "0deg" },
      ],
      { duration: 520 },
    );
  for (const { dataset } of $$("#spot-ice .h-ice__spot"))
    dataset.rank =
      (inGoal ? dataset.pos === "G" && 1 : ranks[dataset.pos]) || "";
  $("#goalie-pick").setAttribute("aria-pressed", String(inGoal));
  $("#goalie-pick").classList.toggle("is-on", inGoal);
  $("#skater").classList.toggle("is-on", !inGoal);
}
$("#goalie-pick").addEventListener("click", () => {
  if (inGoal) return;
  inGoal = true;
  stand();
  feel("light");
  tell(`${CONWAY} plays goalie`, () => {
    inGoal = false;
    stand();
  });
});
$("#skater").addEventListener("click", () =>
  ask("rank", (dialog, form) => {
    const error = $(".field__error", form);
    const picks = $$("select", form);
    for (const select of picks) {
      select.value = ranks[select.name] ? RANKS[ranks[select.name] - 1] : "No";
      select.addEventListener("change", () => {
        error.hidden = true;
        for (const other of picks) other.removeAttribute("aria-invalid");
      });
    }
    form.addEventListener("submit", (event) => {
      if (event.submitter?.value !== "save") return;
      const used = picks.filter(({ value }) => value !== "No");
      const twice = used.filter((one) =>
        used.some((other) => other !== one && other.value === one.value),
      );
      const wrong = twice.length
        ? "Use each rank once"
        : used.some(({ value }) => value === "1st")
          ? ""
          : "Pick a 1st choice";
      if (!wrong) {
        ranks = Object.fromEntries(
          picks.map(({ name, value }) => [name, RANKS.indexOf(value) + 1]),
        );
        inGoal = false;
        dialog.addEventListener("close", () => {
          stand();
          tell("Positions saved");
        });
        return;
      }
      event.preventDefault();
      feel("failure");
      $("span", error).textContent = wrong;
      error.hidden = false;
      const marked = twice.length ? twice : picks;
      for (const select of marked) select.setAttribute("aria-invalid", "true");
      marked[0].focus();
    });
  }),
);

/* ---------- the lineup ---------- */
const lineIce = $("#line-ice");
const line2 = $("#line2");
const posted = $("#posted");
const swap = $("#swap");
const publish = $("#publish");
const SAM = [player(ICE_OWLS, "Dunlop").number, DUNLOP];
const BO = [player(ICE_OWLS, "Moreau").number, MOREAU];
let swapped = false;
let out = false;
const shirt = ([n, name]) => `${sweater("ice-owls", "dark", n)}<b>${name}</b>`;
function lines(moving) {
  const [wing, other] = swapped ? [BO, SAM] : [SAM, BO];
  const spot = $('[data-pos="LW"]', lineIce);
  const seat = $(".line2__man", line2);
  if (spot.dataset.n !== String(wing[0])) {
    const a = spot.getBoundingClientRect();
    const b = seat.getBoundingClientRect();
    spot.innerHTML = shirt(wing);
    spot.dataset.n = wing[0];
    seat.innerHTML = shirt(other);
    if (moving) {
      const x = b.left + b.width / 2 - a.left - a.width / 2;
      const y = b.top + b.height / 2 - a.top - a.height / 2;
      move(
        spot,
        [
          {
            translate: `calc(-50% + ${x}px) calc(-50% + ${y}px)`,
            zIndex: 3,
          },
          { translate: "-50% -50%", zIndex: 3 },
        ],
        { duration: 480 },
      );
      move(seat, [{ translate: `${-x}px ${-y}px` }, { translate: "0 0" }], {
        duration: 480,
      });
      feel("light");
    }
  }
  swap.textContent = out
    ? "Start over"
    : swapped
      ? "Swap back"
      : "Swap left wings";
  publish.hidden = out;
  posted.hidden = !out;
  posted.innerHTML = out
    ? `<span>${icon("hash")}ice-owls</span><b>${wing[1]}, ${HOLLANDER}, ${SHORESY}</b>`
    : "";
}
swap.addEventListener("click", () => {
  swapped = !out && !swapped;
  out = false;
  lines(true);
});
publish.addEventListener("click", () => {
  out = true;
  lines();
  move(
    posted,
    [
      { translate: "-30px 0", opacity: 0 },
      { translate: "0 0", opacity: 1 },
    ],
    { duration: 320 },
  );
  swap.focus({ preventScroll: true });
  feel("success");
  celly(lineIce, { kind: "lineup", colors: OWLS });
});

/* ---------- goalie out ---------- */
const BEATS = [
  [`Try ${GAFFNEY}’s reply`, "The Ice Owls’ net is empty"],
  [
    `Put ${GAFFNEY} in goal`,
    `${GAFFNEY}, number ${SUB_NUMBER}, beside the net`,
  ],
  ["Start over", `${GAFFNEY}, number ${SUB_NUMBER}, in the net`],
];
const net = $("#net");
const next = $("#next-goalie");
// Two posts that run into the ice below and a bar that climbs like every edge.
const cage = () => {
  const { clientWidth: w, clientHeight: h } = $(".cage", net);
  if (!w) return;
  const post = Math.max(13, w * 0.032);
  const rise = (w - post) * Math.tan(Math.PI / 36);
  const [left, right] = [post / 2, w - post / 2];
  const [mesh, frame] = $$(".cage svg > path", net);
  mesh.setAttribute(
    "d",
    `M${left} ${left + rise} ${right} ${left}V${h}H${left}Z`,
  );
  frame.setAttribute(
    "d",
    `M${left} ${h + post}V${left + rise}L${right} ${left}V${h + post}`,
  );
  frame.setAttribute("stroke-width", post);
};
new ResizeObserver(cage).observe(net);
let beat = 0;
const goalie = (n) => {
  beat = n;
  net.dataset.beat = n;
  $$("#beats li").forEach((li, i) => {
    if (i === n) li.setAttribute("aria-current", "step");
    else li.removeAttribute("aria-current");
    li.classList.toggle("is-past", i < n);
  });
  next.textContent = BEATS[n][0];
  net.setAttribute("aria-label", BEATS[n][1]);
};
const alert = scene("net", {
  reset() {
    goalie(0);
    net.dataset.beat = "before";
  },
  end: () => goalie(0),
  at: [
    [1100, () => (net.dataset.beat = "0")],
    [1900, () => {}],
  ],
});
next.addEventListener("click", () => {
  alert.yield();
  goalie((beat + 1) % 3);
  feel(beat === 1 ? "success" : "light");
  if (beat === 1) celly($(".h-net__remy", net), { kind: "sub", colors: OWLS });
});

/* ---------- the ring ---------- */
const RING = 320;
const LEFT = 135;
const meter = $$("#ring-meter i");
const fill = (...parts) => {
  parts.forEach((value, i) => {
    meter[i].style.setProperty("--v", value);
  });
};
let passes = 10;
/** What the ring has cut: in the scene it counts up to `passes`. */
const wear = (n) => {
  roll($("#passes"), String(n));
  say("passes-word", n === 1 ? "pass" : "passes");
  say("cycles", String(n * 2));
  roll($("#ring-left"), String(LEFT - n * 2));
  fill(LEFT - n * 2, n * 2, RING - LEFT);
};
const pair = slab($("#cut-kind"), (value) => cut(+value));
function ring(n) {
  passes = n;
  const used = passes * 2;
  wear(passes);
  say(
    "ring-said",
    `${passes} ${passes === 1 ? "pass" : "passes"}, ${used} cycles, ${LEFT - used} left on the ring`,
  );
  $('[data-pass="1"]').disabled = passes >= 20;
  $('[data-pass="-1"]').disabled = passes <= 1;
  pair(String(passes));
}
const steel = grinder($(".h-ring__ring"));
let left = 0; // passes the ring still has to make
let drawn = 0; // the time of the scene that is drawn
let grinding = 0;
/** One pass; all of them together take six seconds at most. */
const trip = () => Math.min(620, 6000 / passes);
const sharpener = scene("sharpener", {
  reset() {
    cancelAnimationFrame(grinding);
    left = passes;
    drawn = 0;
    this.long = left * trip() + LIFT * 2 + 200;
    steel.start();
    wear(0);
  },
  tick(ms) {
    const done = Math.floor(passes - left);
    left = steel.step(ms - drawn, left, trip());
    drawn = ms;
    const now = Math.floor(passes - left);
    if (now !== done) wear(now);
  },
  end() {
    cancelAnimationFrame(grinding);
    left = 0;
    steel.rest(passes);
    ring(passes);
  },
});
if (still()) steel.rest(passes);
/** Another count is ground at once: the ring makes the passes between. */
function cut(n) {
  sharpener.yield();
  left += Math.abs(n - passes);
  ring(n);
  if (still()) return;
  cancelAnimationFrame(grinding);
  let was = performance.now();
  let after = 0;
  const step = (now) => {
    const ms = Math.min(80, Math.max(0, now - was));
    was = now;
    left = steel.step(ms, left, Math.min(560, 1500 / left));
    if (!left) after += ms;
    if (after <= LIFT + 40) grinding = requestAnimationFrame(step);
  };
  grinding = requestAnimationFrame(step);
}
for (const button of $$("[data-pass]"))
  button.addEventListener("click", () => {
    cut(passes + +button.dataset.pass);
    feel("tick");
  });

/* ---------- the bar, the menu and the chapters ---------- */
const menu = $("#h-menu");
const chapters = $("#chapters");
menu.addEventListener("click", (event) => {
  if (event.target.closest("a")) menu.hidePopover();
});
addEventListener("resize", () => {
  if (menu.matches(":popover-open")) menu.hidePopover();
});
const thumb = $(".chapters__thumb", chapters);
const lit = () => {
  const link = $('[aria-current="true"]', chapters);
  chapters.toggleAttribute("data-none", !link);
  if (!link) return;
  thumb.style.setProperty("--l", `${link.offsetLeft}px`);
  thumb.style.setProperty("--w", `${link.offsetWidth}px`);
};
light(
  [...$$("a", chapters), ...$$(":scope > a", menu)],
  $$("[data-chapter]"),
  lit,
);
new ResizeObserver(lit).observe(chapters);

/* ---------- parts side by side, on a phone ---------- */
for (const run of $$(".run")) {
  const row = $(".run__row", run);
  const tabs = $$(".run__tabs a", run);
  const follow = () => {
    const at = row.scrollLeft / (row.clientWidth || 1);
    run.style.setProperty("--at", at.toFixed(3));
    tabs.forEach((tab, i) => {
      if (i === Math.round(at)) tab.setAttribute("aria-current", "true");
      else tab.removeAttribute("aria-current");
    });
  };
  row.addEventListener("scroll", follow, { passive: true });
  follow();
  // The address stays, so what stands above goes on playing.
  tabs.forEach((tab, i) => {
    tab.addEventListener("click", (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      feel("tick");
      row.scrollTo({
        left: i * row.clientWidth,
        behavior: still() ? "instant" : "smooth",
      });
    });
  });
}

/* ---------- leaving, and coming back ---------- */
// Discord asks which server and shows the permissions; the link goes there by
// itself and says so while it loads.
const said = new Map();
document.addEventListener("click", (event) => {
  const link = event.target.closest?.('[data-out="Discord"]');
  if (
    !link ||
    event.defaultPrevented ||
    event.button ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey
  )
    return;
  said.set(link, link.textContent);
  link.setAttribute("aria-busy", "true");
  link.textContent = "Opening Discord…";
});
addEventListener("pageshow", () => {
  for (const [link, words] of said) {
    link.removeAttribute("aria-busy");
    link.textContent = words;
  }
  said.clear();
});

// A part that you go to is there as it ends; it does not start under you.
addEventListener("hashchange", settle);
if (location.hash) {
  settle();
  requestAnimationFrame(() => requestAnimationFrame(loud));
}
