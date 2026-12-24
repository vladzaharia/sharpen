import { categories } from "../../src/training/practice";
import { clock, stored } from "./bench";
import { club, PEOPLE } from "./club";
import type { Scene } from "./scene";

const FRIDAY = "2026-12-18T12:20";
const id = (action: string) => `tm:me:ice-owls:train-${action}`;

/** The next ice the home speaks of: Saturday, December 19, 12:30 PM. It has no card, so nothing arrives after the screen that is shown. */
const SATURDAY = (bench: Bench) =>
  bench.inServer((_, sql) => {
    sql.exec(
      "INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, rink, jersey, kind, source, status, created_at, updated_at) VALUES ('saturday', 'ice-owls', ?, ?, 'America/Los_Angeles', '2026-12-19', '12:30', '', 'Rink 2', 'dark', 'practice', 'manual', 'scheduled', 0, 0)",
      clock("2026-12-19T12:30"),
      clock("2026-12-19T13:45"),
    );
  });
const scene = (
  title: string,
  act: Parameters<typeof stored>[1],
  seed = club(FRIDAY, SATURDAY),
): Scene => ({ page: "05", title, ...stored(seed, act) });
type Bench = Parameters<Parameters<typeof stored>[1]>[0];
/** Next, then Training, then the library. */
const library = async (bench: Bench) => {
  await bench.command("next", [], "Bo");
  await bench.press("tm:me:-:train", "Bo");
  return bench.press(id("more"), "Bo", ["library"]);
};
const opened = async (bench: Bench) => {
  await library(bench);
  return bench.press(id("drill"), "Bo", ["2.2s"]);
};
const searched = async (
  bench: Bench,
  query: string,
  group?: string,
  category?: string,
) => {
  await library(bench);
  await bench.press(id("search"), "Bo");
  return bench.submit(
    {
      query,
      ...(group && { group }),
      ...(category && {
        category: String(
          categories.indexOf(category as (typeof categories)[number]),
        ),
      }),
    },
    "Bo",
  );
};

const home = async (bench: Bench) => {
  await bench.command("next", [], "Bo");
  return bench.press("tm:me:-:train", "Bo");
};
const more = async (bench: Bench, what: string) => {
  await home(bench);
  return bench.press(id("more"), "Bo", [what]);
};

/** Two drills put into the plan. */
const planned = async (bench: Bench) => {
  for (const drill of ["0.1s", "16.1s"]) {
    await library(bench);
    await bench.press(id("drill"), "Bo", [drill]);
    await bench.press(id("add"), "Bo");
  }
};

/** The club has Hone+, and Bo has begun a ready-made workout. */
const begun = async (bench: Bench) => {
  await bench.inServer((_, sql) => {
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('ice-owls',1,1)",
    );
  });
  await home(bench);
  await bench.press(id("away"), "Bo");
  await bench.press(id("away-also"), "Bo", ["away-show:steady-start"]);
  return bench.press("Start", "Bo");
};

/** Off the ice, with Hone+: the list, or one workout out of it. */
const offIce = async (bench: Bench) => {
  await bench.inServer((_, sql) => {
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('ice-owls',1,1)",
    );
  });
  await home(bench);
  return bench.press(id("away"), "Bo");
};
const workout = async (bench: Bench) => {
  await offIce(bench);
  return bench.press(id("away-also"), "Bo", ["away-show:steady-start"]);
};
const also = (bench: Bench, value: string) =>
  bench.press(id("away-also"), "Bo", [value]);
/** The first choice on the last message whose value starts so. */
const first = (bench: Bench, start = "") =>
  JSON.stringify(bench.out.at(-1)?.message).match(
    new RegExp(`"value":"(${start}[^"]*)"`),
  )?.[1] ?? "";
const planTaken = async (bench: Bench) => {
  await workout(bench);
  await bench.press("Add to my plan", "Bo");
};
const entry = async (bench: Bench) => {
  await done(bench);
  await bench.press("Training log", "Bo");
  return bench.press(id("entry"), "Bo", [first(bench)]);
};

/** Every set of First strides, one press each. */
const done = async (bench: Bench) => {
  await begun(bench);
  for (let set = 1; set < 8; set++) await bench.press("Set done", "Bo");
  bench.at("2026-12-18T12:42");
  return bench.press("Finish workout", "Bo");
};
/** One set, then logged from the pause. */
const partDone = async (bench: Bench) => {
  await begun(bench);
  await bench.press("Set done", "Bo");
  await bench.press("Pause", "Bo");
  bench.at("2026-12-18T12:25");
  return bench.press("Log it", "Bo");
};

const editing = async (bench: Bench) => {
  await begun(bench);
  await bench.press("Pause", "Bo");
  return also(bench, first(bench, "away-edit:"));
};
const routine = async (bench: Bench) => {
  await done(bench);
  await bench.press("Save as a routine", "Bo");
  await bench.submit({ name: "Sunday legs" }, "Bo");
  return bench.press(id("away-routine"), "Bo", [first(bench)]);
};

/** Bo's plan with Rae: two drills, skated from the first. */
const running = async (bench: Bench) => {
  for (const drill of ["2.2s", "1.2s"]) {
    await library(bench);
    await bench.press(id("drill"), "Bo", [drill]);
    await bench.press(id("add"), "Bo");
  }
  await more(bench, "plan");
  await bench.press(id("more"), "Bo", ["players"]);
  await bench.press(id("picked"), "Bo", ["Bo"]);
  await bench.press(id("picked"), "Bo", ["Rae"]);
  return bench.press("Start", "Bo");
};

/** Bo's plan for two, to be shared with Rae. */
const shareForm = async (bench: Bench) => {
  await planned(bench);
  await more(bench, "plan");
  await bench.press(id("more"), "Bo", ["adjust"]);
  await bench.submit({ group: "2s" }, "Bo");
  return bench.press("Share", "Bo");
};
const sharedPlan = async (bench: Bench) => {
  await shareForm(bench);
  await bench.submit(
    { who: PEOPLE.Rae.id, note: "Bring a dark sweater" },
    "Bo",
  );
  return bench.press(id("skate"), "Bo", [first(bench)]);
};
/** A goalie's home: the view is chosen with Hone+. */
const inNet = async (bench: Bench) => {
  await bench.inServer((_, sql) => {
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('ice-owls',1,1)",
    );
  });
  await home(bench);
  return bench.press(id("position"), "Bo", ["goalie"]);
};
const loggedSkate = async (bench: Bench) => {
  await planned(bench);
  await more(bench, "plan");
  await bench.press(id("more"), "Bo", ["finish"]);
  await bench.submit({}, "Bo");
  return bench.press(id("entry"), "Bo", [first(bench)]);
};

const scenes: Scene[] = [
  scene("A goalie", inNet),
  scene("No ice coming", home, club(FRIDAY)),
  scene("Set", async (bench) => {
    await home(bench);
    return bench.press("Set for Saturday", "Bo");
  }),
  scene("Share it", shareForm),
  scene("A shared plan", sharedPlan),
  scene("Saved drills", async (bench) => {
    await opened(bench);
    await bench.press("Save it", "Bo");
    return more(bench, "saved");
  }),
  scene("Build one", async (bench) => {
    await planned(bench);
    await more(bench, "plan");
    await bench.press(id("more"), "Bo", ["presets"]);
    return bench.press("Build a plan", "Bo");
  }),
  scene("Adjust the plan", async (bench) => {
    await planned(bench);
    await more(bench, "plan");
    return bench.press(id("more"), "Bo", ["adjust"]);
  }),
  scene("There is one already", async (bench) => {
    await planned(bench);
    await more(bench, "plan");
    await bench.press(id("more"), "Bo", ["presets"]);
    await bench.press(id("session"), "Bo", [first(bench)]);
    return bench.press("Use this plan", "Bo");
  }),
  scene("A logged session", loggedSkate),
  scene("Saved as a routine", async (bench) => {
    await done(bench);
    await bench.press("Save as a routine", "Bo");
    return bench.submit({ name: "Sunday legs" }, "Bo");
  }),
  scene("Off the ice, a workout under way", async (bench) => {
    await begun(bench);
    await home(bench);
    return bench.press(id("away"), "Bo");
  }),
  scene("Log it", async (bench) => {
    await running(bench);
    await bench.press("Done, next drill", "Bo");
    return bench.press("Log it", "Bo");
  }),
  scene("On the ice", async (bench) => {
    await running(bench);
    return bench.press(id("runpart"), "Bo", ["how"]);
  }),
  scene("The last drill", async (bench) => {
    await running(bench);
    return bench.press("Done, next drill", "Bo");
  }),
  scene("Roles swapped", async (bench) => {
    await running(bench);
    return bench.press("Swap roles", "Bo");
  }),
  scene("Changing an exercise", editing),
  scene("Correcting a set", async (bench) => {
    await editing(bench);
    return also(bench, first(bench, "away-dose:"));
  }),
  scene("Adding an exercise", async (bench) => {
    await begun(bench);
    await bench.press("Pause", "Bo");
    return also(bench, first(bench, "away-insert:"));
  }),
  scene("A routine", routine),
  scene("My routines", async (bench) => {
    await routine(bench);
    return bench.press("Back", "Bo");
  }),
  scene("Delete a routine", async (bench) => {
    await routine(bench);
    return also(bench, first(bench, "away-drop:"));
  }),
  scene("A built workout", async (bench) => {
    await offIce(bench);
    await also(bench, "away-build:");
    return bench.submit(
      {
        place: "Skater · Home",
        time: "15 min",
        gear: "No equipment",
        level: "Beginner",
        intensity: "Moderate",
      },
      "Bo",
    );
  }),
  // Without Saturday's practice: its reminder would land after the home.
  scene("Without Hone+: Training: The morning after", home, club(FRIDAY)),
  scene("My plan, nothing yet", (bench) => more(bench, "plan")),
  scene("My plan", async (bench) => {
    await planned(bench);
    return more(bench, "plan");
  }),
  scene("Changing the plan", async (bench) => {
    await planned(bench);
    await more(bench, "plan");
    return bench.press(id("order"), "Bo");
  }),
  scene("Training log", (bench) => more(bench, "log")),
  scene("The log", async (bench) => {
    await planned(bench);
    await more(bench, "plan");
    await bench.press(id("more"), "Bo", ["finish"]);
    return bench.submit({}, "Bo");
  }),
  // Without Saturday's practice: its reminder would be the last message.
  scene("A set", begun, club(FRIDAY)),
  scene("Rest", async (bench) => {
    await begun(bench);
    await bench.press("Set done", "Bo");
    return bench.press("Set done", "Bo");
  }),
  scene("Paused", async (bench) => {
    await begun(bench);
    await bench.press("Set done", "Bo");
    return bench.press("Pause", "Bo");
  }),
  scene("Done", done),
  scene("Done in part", partDone),
  scene("Workout log", async (bench) => {
    await done(bench);
    return bench.press("Training log", "Bo");
  }),
  scene("A logged workout", entry),
  scene("Remove from log", async (bench) => {
    await entry(bench);
    return bench.press("Remove from log", "Bo");
  }),
  scene("Off the ice", offIce),
  scene("More on this list", async (bench) => {
    await offIce(bench);
    return bench.press("More", "Bo");
  }),
  scene("A workout", workout),
  scene("An exercise list", async (bench) => {
    await offIce(bench);
    await bench.press("More", "Bo");
    return also(bench, "away-moves:skater.0");
  }),
  scene("An exercise", async (bench) => {
    await workout(bench);
    return also(bench, first(bench));
  }),
  scene("What you need", async (bench) => {
    await workout(bench);
    await also(bench, first(bench));
    return also(bench, first(bench, "away-part:"));
  }),
  scene("Finding an exercise", async (bench) => {
    await offIce(bench);
    return bench.press("Find an exercise", "Bo");
  }),
  scene("Skills", async (bench) => {
    await offIce(bench);
    await bench.press("More", "Bo");
    return also(bench, "away-skills:");
  }),
  scene("A skill", async (bench) => {
    await offIce(bench);
    await bench.press("More", "Bo");
    await also(bench, "away-skills:");
    return bench.press(id("away-skill"), "Bo", [first(bench)]);
  }),
  scene("The off-ice plan", async (bench) => {
    await planTaken(bench);
    await home(bench);
    await bench.press(id("away"), "Bo");
    await bench.press("More", "Bo");
    return also(bench, "away-plan:");
  }),
  scene("Replace the plan", async (bench) => {
    await planTaken(bench);
    await home(bench);
    await bench.press(id("away"), "Bo");
    await also(bench, "away-show:edge-control");
    return bench.press("Add to my plan", "Bo");
  }),
  scene("Remove an exercise", async (bench) => {
    await editing(bench);
    return also(bench, first(bench, "away-remove-x:"));
  }),
  scene("End without logging", async (bench) => {
    await begun(bench);
    await bench.press("Set done", "Bo");
    await bench.press("Pause", "Bo");
    return also(bench, first(bench, "away-end:"));
  }),
  scene("A drill", opened),
  scene("Another part of it", async (bench) => {
    await opened(bench);
    return bench.press(id("part"), "Bo", ["watch"]);
  }),
  scene("The library", library),
  scene("Search", async (bench) => {
    await library(bench);
    return bench.press(id("search"), "Bo");
  }),
  scene("Found", (bench) => searched(bench, "pass")),
  scene("Nothing found", (bench) => searched(bench, "", "1s", "Goalie")),
];
export default scenes;
