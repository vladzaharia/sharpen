import { counted, TRAINING_TITLES } from "../../copy";
import { gameDateTime } from "../../core/game-clock";
import { pick, press } from "../../discord/parts";
import { escapeMarkdown, escapeText } from "../../discord-layout";
import { textEmoji } from "../../emojis";
import type { Exercise } from "../../training/away/catalog";
import {
  exerciseLabel,
  forPosition,
  otherPosition,
} from "../../training/away/positions";
import { workouts } from "../../training/away/presets";
import {
  activeSheet,
  currentSet,
  exercise,
  exerciseRating,
  loggedSheet,
  planKey,
  planLimit,
  type Routine,
  routine,
  safety,
} from "../../training/away/session";
import {
  DEFAULT_LOAD_UNIT,
  doseText,
  elapsedSeconds,
  type LoadUnit,
  limits,
  measure,
  movementFor,
  previousSet,
  recorded,
  secondsLeft,
  setCount,
  sideWord,
  type Workout,
} from "../../training/away/workout";
import { ratingText } from "../../training/platform";
import { awayLibrary, browse } from "./discord-away-library";
import { check, keyOf, type Training } from "./discord-controls";
import { five, panel, some, usClub } from "./discord-library";
import { gearWords, routines } from "./discord-routines";
import { trainingLog } from "./discord-sessions";
import { editWorkout } from "./discord-workout";

const sets = (x: { sets: number; reps: string }) =>
  `${counted(x.sets, "set")} of ${x.reps.replace(/ reps\b/, "")}`;
/** The parts of an exercise that are read before or after, not while doing it. */
const parts = {
  need: "What you need",
  watch: "What to watch for",
  easier: "Easier and harder",
} as const;
function partLines(x: Exercise, part: keyof typeof parts) {
  const other = otherPosition(x);
  if (part === "need")
    return [
      `${gearWords(x.equipment)}. ${exerciseLabel(x)}, ${x.focus.toLowerCase()}, ${ratingText(exerciseRating(x)).replace(" · ", ", ").toLowerCase()}`,
      `**Muscles:** ${x.muscles}`,
      x.why,
      other ? `**${other.focus}:** ${other.why}` : "",
      `**Setup:** ${x.setup}`,
      safety,
    ];
  if (part === "easier")
    return [`**Easier:** ${x.easier}`, `**Harder:** ${x.harder}`];
  return [
    `**Form check:** ${x.fix}`,
    `**Target:** ${x.target}`,
    `[Exercise guide](${x.source})`,
  ];
}
const address = (button: object) => (button as { url: string }).url;

/** An exercise or a ready-made workout; `from` is where Back leads. */
function detail(c: Training, key: string, from?: string, part?: string) {
  const plan = routine(key);
  check(plan, "Workout unavailable.");
  const original = exercise(key);
  // A list of one role's exercises keeps that role, and Back returns to it.
  const [, listed, page = "0"] =
    (from ?? c.arg).match(/^moves\.(goalie|skater)(?:\.(\d+))?/) ?? [];
  const library = listed as Exercise["role"] | undefined;
  const role = library ?? c.practice.position ?? plan.role;
  const x = original && (forPosition(original, role) ?? original);
  const back = from?.startsWith("skill-")
    ? c.id("away-skill", from.slice(6))
    : from === "plan"
      ? c.id("away-plan")
      : from === "resume"
        ? c.id("away-resume")
        : from && routine(from)
          ? c.id("away-show", from)
          : library
            ? c.id("away-moves", `${library}.${page}`)
            : c.id("away", role);
  const active = c.practice.strength?.active;
  const start = active
    ? press("goon", c.id("away-resume"))
    : press("start", c.id("away-start", c.stamp(key)));
  if (!x)
    return panel(c, {
      title: plan.minutes
        ? `${plan.title}, ${counted(plan.minutes, "minute")}`
        : plan.title,
      lines: [
        gearWords(plan.gear),
        ...five(plan.moves.map((m) => `**${m.title}:** ${sets(m)}`)),
      ],
      body: [
        some(
          start,
          press("addplan", c.id("away-copy", c.stamp(key)), { look: "plain" }),
        ),
        pick(c.id("away-also"), "More on this workout", [
          ...plan.moves.map((m) => ({
            ...choice(m.title, "away-show", `${m.id}_${key}`),
            note: "How to do it",
          })),
          choice("Find an exercise", "away-search", role),
        ]),
      ],
      back,
    });
  if (part && part in parts)
    return panel(c, {
      title: `${x.title}: ${parts[part as keyof typeof parts].toLowerCase()}`,
      lines: partLines(x, part as keyof typeof parts),
      back: c.id("away-show", from ? `${x.id}_${from}` : x.id),
    });
  const ids = c.practice.strength?.plan ?? [];
  const added = ids.includes(x.id);
  const saved = c.practice.strength?.saved.includes(x.id);
  const at = from ? `${x.id}_${from}` : x.id;
  return panel(c, {
    title: `${x.title}, ${sets(x)}`,
    lines: [
      `${x.rest} seconds of rest, ${gearWords(x.equipment).toLowerCase()}`,
      ...x.steps.map((s, i) => `${i + 1}. ${s}`),
    ],
    body: [
      some(
        start,
        (added || ids.length < planLimit) &&
          press(
            added ? "unplan" : "addplan",
            c.id(added ? "away-remove" : "away-add", c.stamp(x.id)),
            { look: "plain" },
          ),
        press(
          "open",
          address(c.open("Movement demo", { away: x.id, role: library })),
          {
            label: "Movement demo",
          },
        ),
      ),
      pick(c.id("away-also"), "More on this exercise", [
        ...Object.entries(parts).map(([id, label]) =>
          choice(label, "away-part", `${id}_${at}`),
        ),
        choice(
          saved ? "Unsave" : "Save",
          saved ? "away-unsave" : "away-save",
          from ? `${c.stamp(x.id)}_${from}` : c.stamp(x.id),
        ),
        choice("My off-ice plan", "away-plan"),
      ]),
    ],
    back,
  });
}
function planLines(plan: Routine) {
  return [
    gearWords(plan.gear),
    ...five(plan.moves.map((x) => `**${x.title}:** ${sets(x)}`)),
  ];
}
const planTitle = (plan?: Routine) =>
  plan
    ? `Off-ice plan, ${counted(plan.moves.length, "exercise")}`
    : "Off-ice plan";
const ownPlan = (c: Training) => {
  const key = planKey(c.practice.strength?.plan ?? []);
  return key ? routine(key) : undefined;
};
/** A plan taken from a ready-made workout keeps its name. */
const planName = (plan: Routine) =>
  workouts.find(
    (w) =>
      routine(w.id)
        ?.moves.map((m) => m.id)
        .join() === plan.moves.map((m) => m.id).join(),
  )?.title ?? "Off-ice plan";
function myPlan(c: Training, done?: string) {
  const plan = ownPlan(c);
  const active = c.practice.strength?.active;
  return panel(c, {
    done,
    title: planTitle(plan),
    lines: plan ? planLines(plan) : ["No exercises in your plan"],
    body: [
      some(
        active
          ? press("goon", c.id("away-resume"))
          : plan && press("start", c.id("away-start", c.stamp(plan.key))),
        plan && press("changeplan", c.id("away-change")),
      ),
      pick(c.id("away-also"), "More on this plan", [
        ...(plan?.moves ?? []).map((m) => ({
          ...choice(m.title, "away-show", `${m.id}_plan`),
          note: "How to do it",
        })),
        choice("Skater workouts", "away-home", "skater"),
        choice("Goalie workouts", "away-home", "goalie"),
        choice("Skills", "away-skills"),
      ]),
    ],
    back: c.id("away", c.practice.position ?? "skater"),
  });
}
function changePlan(c: Training) {
  const plan = ownPlan(c);
  if (!plan) return myPlan(c);
  const each = (label: string, action: string, from: number) =>
    plan.moves
      .slice(from)
      .map((x, i) =>
        choice(`${label} ${i + from + 1}. ${x.title}`, action, c.stamp(x.id)),
      );
  return panel(c, {
    title: "Change my off-ice plan",
    lines: planLines(plan),
    body: [
      pick(c.id("away-also"), "Change the plan", [
        ...each("Move up", "away-earlier", 1),
        ...each("Remove", "away-remove", 0),
      ]),
    ],
    back: c.id("away-plan"),
  });
}

/** A workout left open for hours says nothing about how long it took. */
const minutesOf = (seconds: number) =>
  seconds > 4 * 3600
    ? ""
    : seconds > 90 * 60
      ? counted(Math.round(seconds / 3600), "hour")
      : counted(Math.max(1, Math.round(seconds / 60)), "minute");
/** `total` is the sets planned, where the log kept only those that were done. */
function doneTitle(
  name: string,
  sheet: Workout,
  total: number,
  seconds?: number,
) {
  const done = setCount(sheet);
  const took = seconds === undefined ? "" : minutesOf(seconds);
  if (done < total)
    return `${name}, ${done} of ${counted(total, "set")}${took && ` in ${took}`}`;
  return `${name}, done${took && ` in ${took}`}`;
}
const doneLines = (sheet: Workout, unit: LoadUnit) =>
  sheet.lines.map((line) => {
    const x = movementFor(line.id);
    const sets = line.sets.map((d) =>
      doseText(x, d, unit).replace(sideWord(x), ""),
    );
    const summary = sets.every((s) => s === sets[0])
      ? `${sets.length} × ${sets[0]}`
      : counted(sets.length, "set");
    return `**${x.title}:** ${summary}${sideWord(x)}`;
  });
/** The first clause of a form check, as something to keep. */
const keep = (fix: string) => {
  const clause = (fix.split(/[.;]/)[0] ?? "").replace(/^Keep /, "");
  return clause.charAt(0).toLowerCase() + clause.slice(1);
};
/** "Split squat, 3 sets of 8", where the set just done was an exercise's last. */
function finished(sheet: Workout) {
  const order = (line: Workout["lines"][number]) =>
    Math.max(0, ...line.sets.map((s) => s.order ?? 0));
  const line = [...sheet.lines].sort((a, b) => order(b) - order(a))[0];
  const first = line?.sets[0];
  if (!line || !first || line.sets.some((s) => s.order === undefined)) return;
  const x = movementFor(line.id);
  const seconds = measure(x).timed ? " seconds" : "";
  return `${x.title}, ${counted(line.sets.length, "set")} of ${first.value}${seconds}${sideWord(x)}`;
}
/** The ticket of a workout that was done, torn: how long it took, or how much of it was done. */
function usedTicket(
  c: Training,
  at: number,
  sheet: Workout,
  total: number,
  seconds?: number,
) {
  const done = setCount(sheet);
  const took = seconds === undefined ? "" : minutesOf(seconds);
  const [big = "", word = ""] = (
    done < total
      ? `${done} of ${counted(total, "set")}`
      : took || counted(done, "set")
  ).split(/ (.*)/);
  return {
    face: "workout",
    alt: `${sheet.name}, ${done < total ? "" : "done, "}${big} ${word}`,
    data: {
      us: usClub(c),
      name: sheet.name,
      big,
      word,
      day: c.weekday(at, false),
      date: String(gameDateTime(at, c.zone(at)).day),
    },
  } as const;
}
/** A workout just logged: how long it took and what was done. */
function logged(c: Training, total?: number, id?: string) {
  const state = c.practice.strength;
  const item = state?.log.find((w) => w.id === id) ?? state?.log[0];
  const sheet = item && loggedSheet(item);
  if (!item || !sheet) return trainingLog(c);
  const day = c.weekday(item.at);
  const planned = total ?? setCount(sheet);
  const seconds = elapsedSeconds(item, item.at);
  return panel(c, {
    done: `${day} is logged`,
    title: doneTitle(escapeMarkdown(sheet.name), sheet, planned, seconds),
    picture: usedTicket(c, item.at, sheet, planned, seconds),
    lines: five(doneLines(sheet, state?.unit ?? DEFAULT_LOAD_UNIT)),
    body: [
      some(
        press("routine", c.id("away-keep", c.stamp(keyOf(item.id)))),
        press("removelog", c.id("away-delete", c.stamp(keyOf(item.id)))),
        press("workoutlog", c.id("away-log")),
      ),
    ],
    back: c.id("away", c.practice.position ?? "skater"),
  });
}

/** A choice that answers as the button of the same action would. */
const choice = (label: string, action: string, arg = "") => ({
  label,
  value: `${action}:${arg}`,
});

/** The workout under way: the set to do, the rest before it, or where it was stopped. */
function active(c: Training) {
  const state = c.practice.strength;
  const run = state?.active;
  const sheet = run && activeSheet(run);
  if (!run || !sheet || !state) return trainingLog(c);
  const step = currentSet(state);
  const stamp = c.stamp(run.key);
  const left = secondsLeft(run, c.data.now);
  const unit = state.unit ?? DEFAULT_LOAD_UNIT;
  const name = escapeMarkdown(sheet.name);
  const end = press("endit", c.id("away-end", stamp));
  const undo = run.done > 0 && press("undo", c.id("away-undo", stamp));
  const back = c.id("away", step?.x.role ?? c.practice.position ?? "skater");
  const options = [
    ...(step
      ? [
          choice("How to do it", "away-show", `${step.x.id}_resume`),
          choice(
            state.saved.includes(step.x.id)
              ? "Unsave exercise"
              : "Save exercise",
            state.saved.includes(step.x.id) ? "away-unsave" : "away-save",
            c.stamp(step.x.id),
          ),
        ]
      : []),
    ...(sheet.lines.length < limits.exercises
      ? [choice("Add exercise", "away-insert", c.stamp())]
      : []),
    ...sheet.lines.map((l, i) =>
      choice(
        `Edit ${i + 1}. ${movementFor(l.id).title}`,
        "away-edit",
        `${c.stamp()}.${i}`,
      ),
    ),
    choice("Edit workout", "away-title", c.stamp()),
    choice(unit === "lb" ? "Use kg" : "Use lb", "away-unit", c.stamp()),
    ...(sheet.lines.length
      ? [choice("Save as a routine", "away-keep", c.stamp("active"))]
      : []),
    choice("End without logging", "away-end", stamp),
  ];
  const more = pick(c.id("away-also"), "More on this workout", options);
  // Changing the workout is for while it is stopped; a set keeps only its own.
  if (run.paused !== undefined)
    return panel(c, {
      title: step
        ? `${name}, stopped at ${step.x.title.toLowerCase()}`
        : `${name}, paused`,
      lines: [`**Done:** ${run.done} of ${counted(setCount(sheet), "set")}`],
      body: [
        some(
          press("goon", c.id("away-go", c.stamp())),
          run.done > 0 && press("logit", c.id("away-finish", c.stamp())),
          undo,
        ),
        more,
      ],
      back,
    });
  const note = escapeText(sheet.note ?? "");
  if (!step && run.done > 0)
    return panel(c, {
      title: doneTitle(
        name,
        recorded(sheet),
        setCount(sheet),
        elapsedSeconds(run, c.data.now),
      ),
      lines: [note, ...doneLines(recorded(sheet), unit)],
      body: [
        some(
          press("logit", c.id("away-finish", c.stamp())),
          press("routine", c.id("away-keep", c.stamp("active"))),
          undo,
          end,
        ),
        more,
      ],
      back,
    });
  if (!step)
    return panel(c, {
      title: name,
      lines: [note, "No exercises yet"],
      body: [
        some(
          sheet.lines.length < limits.exercises &&
            press("addexercise", c.id("away-insert", c.stamp())),
          undo,
          end,
        ),
        more,
      ],
      back,
    });
  const { x, line, n, last, index, set } = step;
  const previous = previousSet(state.log, x.id, n - 1);
  const how = pick(c.id("away-also"), "More on this set", [
    choice("How to do it", "away-show", `${step.x.id}_resume`),
    choice(
      state.saved.includes(step.x.id) ? "Unsave exercise" : "Save exercise",
      state.saved.includes(step.x.id) ? "away-unsave" : "away-save",
      c.stamp(step.x.id),
    ),
  ]);
  const movement = measure(x);
  const picture = {
    face: "set",
    alt: `${x.title}, ${doseText(x, set, unit)}${sideWord(x)}, set ${n} of ${line.sets.length}`,
    data: {
      us: usClub(c),
      name: x.title,
      big: String(set.value),
      word: movement.sides ? "each side" : movement.timed ? "seconds" : "reps",
      set: n,
      sets: line.sets.length,
    },
  } as const;
  if (left > 0)
    return panel(c, {
      title: `Rest, then ${x.title.toLowerCase()}`,
      done: finished(sheet),
      picture,
      lines: [
        note,
        `${textEmoji("clock")} **Go:** <t:${c.data.now + left}:T>, after ${left} seconds`,
        `**Set ${n} of ${line.sets.length}:** ${doseText(x, set, unit)}${movement.sides ? " on each side" : ""}`,
      ],
      body: [
        some(
          press(last ? "finishworkout" : "setdone", c.id("away-set", stamp)),
          press("skiprest", c.id("away-skip", c.stamp())),
          press("more15", c.id("away-extend", c.stamp())),
        ),
        some(undo, press("pause", c.id("away-pause", c.stamp()))),
      ],
      back,
    });
  return panel(c, {
    title: `${x.title}, set ${n} of ${line.sets.length}`,
    picture,
    lines: [
      note,
      set.kind && set.kind !== "Working" ? `**Kind:** ${set.kind}` : "",
      set.grams || line.note
        ? `**Do:** ${doseText(x, set, unit)}${sideWord(x)}`
        : "",
      previous ? `**Last time:** ${doseText(x, previous, unit)}` : "",
      escapeText(line.note ?? ""),
      `**Keep:** ${keep(x.fix)}`,
      last ? "" : `**Then:** ${line.rest} seconds of rest`,
    ],
    body: [
      some(
        press(last ? "finishworkout" : "setdone", c.id("away-set", stamp)),
        press("changeset", c.id("away-fill", c.stamp(`${index}.${n - 1}`))),
        press("pause", c.id("away-pause", c.stamp())),
        undo,
      ),
      how,
    ],
    back,
  });
}
export function awayAction(c: Training, action: string) {
  if (action !== "away" && !action.startsWith("away-")) return;
  check(c.data.plus && c.data.hone, `${TRAINING_TITLES.away} unavailable.`);
  const key = c.arg.split(".")[1] ?? "";
  switch (action) {
    case "away-empty":
      c.change({ op: "workout", move: "empty" }, c.stamp());
      return active(c);
    // Older messages ask under this name; the log's own "Remove" takes it back.
    case "away-wrap":
    case "away-finish":
    case "away-go": {
      const run = c.practice.strength?.active;
      check(run);
      const sheet = activeSheet(run);
      check(sheet);
      const total = setCount(sheet);
      c.change(
        {
          op: "workout",
          move: action === "away-go" ? "resume" : "finish",
          key: run.key,
        },
        c.stamp(),
      );
      return action === "away-go" ? active(c) : logged(c, total);
    }
    case "away-build":
    case "away-generate":
    case "away-begin":
    case "away-focus":
    case "away-next":
    case "away-keep":
    case "away-store":
    case "away-routines":
    case "away-routine":
    case "away-use":
    case "away-erase":
    case "away-drop":
      return routines(c, action) ?? active(c);
    case "away-plan":
      return myPlan(c);
    case "away-change":
      return changePlan(c);
    case "away-add":
    case "away-earlier":
    case "away-later":
    case "away-remove": {
      const id = c.value ?? key;
      const move =
        action === "away-add"
          ? "add"
          : action === "away-earlier"
            ? "earlier"
            : action === "away-later"
              ? "later"
              : "remove";
      c.change(
        { op: "strength", move, key: id },
        c.value ? c.stamp() : c.stamp(key),
      );
      // Moved or taken out from the Change view: stay there for the next one.
      return c.value && action !== "away-add" ? changePlan(c) : myPlan(c);
    }
    case "away-copy":
    case "away-replace": {
      const proposed = routine(key);
      check(
        proposed && !exercise(key) && c.arg === c.stamp(key),
        "Open the workout again.",
      );
      const existing = planKey(c.practice.strength?.plan ?? []);
      if (existing === planKey(proposed.moves.map((x) => x.id)))
        return myPlan(c);
      const mine = ownPlan(c);
      if (mine && action === "away-copy")
        return panel(c, {
          title: "Replace your off-ice plan?",
          lines: [
            `**Yours:** ${planName(mine)}, ${counted(mine.moves.length, "exercise")}`,
            `**New:** ${proposed.title}, ${counted(proposed.moves.length, "exercise")}`,
          ],
          body: [
            some(
              press("replaceplan", c.id("away-replace", c.arg), {
                label: "Replace it",
              }),
              press("keepplan", c.id("away-show", key)),
            ),
          ],
          back: "",
        });
      c.change({ op: "strength", move: "copy", key }, c.stamp(key));
      return myPlan(c, `${proposed.title} is your off-ice plan`);
    }
    case "away-cancel":
      return detail(c, c.arg);
    case "away-part": {
      const [part, shown = "", from] = c.arg.split("_");
      return detail(c, shown, from, part);
    }
    case "away-show": {
      // A list on an earlier message names the exercise; its id names the list.
      if (c.value) return detail(c, c.value, c.arg.replace(/^more\.\d+\./, ""));
      const [shown = "", from] = c.arg.split("_");
      return detail(c, shown, from);
    }
    case "away-save":
    case "away-unsave": {
      // "_moves.goalie.1" after the exercise: where it was opened.
      const [stamped = "", from] = c.arg.split("_");
      const shown = stamped.split(".")[1] ?? "";
      c.change(
        {
          op: "strength",
          key: shown,
          move: action === "away-save" ? "save" : "unsave",
        },
        from ? `${c.stamp(shown)}_${from}` : c.stamp(shown),
      );
      return c.practice.strength?.active ? active(c) : detail(c, shown, from);
    }
    case "away-resume":
      return active(c);
    case "away-end": {
      const run = c.practice.strength?.active;
      const sheet = run && activeSheet(run);
      check(
        run && sheet && run.key === key && c.stamp(key) === c.arg,
        "Open your current workout.",
      );
      return panel(c, {
        title: `End ${escapeMarkdown(sheet.name)} without logging?`,
        lines: [
          run.done
            ? `${counted(run.done, "set")} ${run.done === 1 ? "is" : "are"} lost`
            : "",
        ],
        body: [
          some(
            press("endit", c.id("away-stop", c.arg), { look: "danger" }),
            press("keepit", c.id("away-resume")),
          ),
        ],
        back: "",
      });
    }
    case "away-start":
    case "away-stop":
    case "away-set":
    case "away-undo": {
      const plan = routine(key);
      const run = c.practice.strength?.active;
      const live = run && activeSheet(run);
      check(plan || live, "Workout unavailable.");
      const move =
        action === "away-start"
          ? "start"
          : action === "away-stop"
            ? "stop"
            : action === "away-undo"
              ? "undo"
              : "set";
      const planned = live && setCount(live);
      c.change({ op: "strength", key, move }, c.stamp(key));
      if (move === "stop")
        return browse(
          c,
          plan?.role ?? "skater",
          "away",
          0,
          "Workout ended, nothing logged",
        );
      if (move === "set" && !c.practice.strength?.active)
        return logged(c, planned);
      return active(c);
    }
    case "away-log":
      return trainingLog(c);
    case "away-repeat":
    case "away-entry":
    case "away-delete":
    case "away-forget": {
      const item = c.practice.strength?.log.find(
        (w) => keyOf(w.id) === (action === "away-entry" ? c.value : key),
      );
      check(item, "Workout unavailable.");
      const plan = loggedSheet(item);
      check(plan);
      const id = c.stamp(keyOf(item.id));
      if (action === "away-repeat") {
        c.change({ op: "workout", move: "repeat", id: item.id }, id);
        return active(c);
      }
      if (action === "away-forget") {
        c.change({ op: "strength", move: "forget", key: item.id }, id);
        return trainingLog(c);
      }
      if (action === "away-delete") {
        check(c.arg === id);
        return panel(c, {
          title: `Remove ${c.weekday(item.at)}'s ${escapeMarkdown(plan.name)} from the log?`,
          body: [
            some(
              press("removeit", c.id("away-forget", id)),
              press("keepit", c.id("away-log")),
            ),
          ],
          back: "",
        });
      }
      const duration = elapsedSeconds(item, item.at);
      const unit = c.practice.strength?.unit ?? DEFAULT_LOAD_UNIT;
      const took = duration === undefined ? "" : minutesOf(duration);
      return panel(c, {
        title: `${escapeMarkdown(plan.name)}, ${c.day(item.at)}`,
        lines: [
          `${counted(setCount(plan), "set")}${took && `, ${took}`}`,
          escapeText(plan.note ?? ""),
          ...plan.lines.map((line) => {
            const x = movementFor(line.id);
            return `**${x.title}:** ${line.sets.map((s) => doseText(x, s, unit)).join(", ")}`;
          }),
          `[Workout details](${address(c.open("Workout details", { away: "log" }))})`,
        ],
        body: [
          some(
            c.practice.strength?.active
              ? press("goon", c.id("away-resume"))
              : press("repeat", c.id("away-repeat", id)),
            press("routine", c.id("away-keep", id)),
            press("removelog", c.id("away-delete", id)),
          ),
        ],
        back: c.id("away-log"),
      });
    }
    default:
      return awayLibrary(c, action) ?? editWorkout(c, action) ?? active(c);
  }
}
