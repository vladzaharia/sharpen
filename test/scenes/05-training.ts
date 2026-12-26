import { env } from "cloudflare:test";
import still from "../../public/rink-cards/kirkland.jpg?inline";
import type { Env } from "../../src/env";
import { stillsPath } from "../../src/team/coaching/resources";
import { categories } from "../../src/training/practice";
import { guildId } from "../helpers";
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
  await bench.command("next", [], "Moreau");
  await bench.press("tm:me:-:train", "Moreau");
  return bench.press(id("more"), "Moreau", ["library"]);
};
const opened = async (bench: Bench) => {
  await library(bench);
  return bench.press(id("drill"), "Moreau", ["2.2s"]);
};
const searched = async (
  bench: Bench,
  query: string,
  group?: string,
  category?: string,
) => {
  await library(bench);
  await bench.press(id("search"), "Moreau");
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
    "Moreau",
  );
};

const home = async (bench: Bench) => {
  await bench.command("next", [], "Moreau");
  return bench.press("tm:me:-:train", "Moreau");
};
const more = async (bench: Bench, what: string) => {
  await home(bench);
  return bench.press(id("more"), "Moreau", [what]);
};

/** With Hone+ the workouts at home are in "More from Hone+". */
const offTheIce = (bench: Bench) => bench.press(id("more"), "Moreau", ["away"]);

/** Two drills put into the plan. */
const planned = async (bench: Bench) => {
  for (const drill of ["0.1s", "16.1s"]) {
    await library(bench);
    await bench.press(id("drill"), "Moreau", [drill]);
    await bench.press(id("add"), "Moreau");
  }
};

/** The club has Hone+, and Moreau has begun a ready-made workout. */
const begun = async (bench: Bench) => {
  await bench.inServer((_, sql) => {
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('ice-owls',1,1)",
    );
  });
  await home(bench);
  await offTheIce(bench);
  await bench.press(id("away-also"), "Moreau", ["away-show:steady-start"]);
  return bench.press("Start", "Moreau");
};

/** Off the ice, with Hone+: the list, or one workout out of it. */
const offIce = async (bench: Bench) => {
  await bench.inServer((_, sql) => {
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('ice-owls',1,1)",
    );
  });
  await home(bench);
  return offTheIce(bench);
};
const workout = async (bench: Bench) => {
  await offIce(bench);
  return bench.press(id("away-also"), "Moreau", ["away-show:steady-start"]);
};
const also = (bench: Bench, value: string) =>
  bench.press(id("away-also"), "Moreau", [value]);
/** The first choice on the last message whose value starts so. */
const first = (bench: Bench, start = "") =>
  JSON.stringify(bench.out.at(-1)?.message).match(
    new RegExp(`"value":"(${start}[^"]*)"`),
  )?.[1] ?? "";
const planTaken = async (bench: Bench) => {
  await workout(bench);
  await bench.press("Add to my plan", "Moreau");
};
const entry = async (bench: Bench) => {
  await done(bench);
  await bench.press("Workout log", "Moreau");
  return bench.press(id("entry"), "Moreau", [first(bench)]);
};

/** Every set of First strides, one press each. */
const done = async (bench: Bench) => {
  await begun(bench);
  for (let set = 1; set < 8; set++) await bench.press("Set done", "Moreau");
  bench.at("2026-12-18T12:42");
  return bench.press("Finish workout", "Moreau");
};
/** One set, then logged from the pause. */
const partDone = async (bench: Bench) => {
  await begun(bench);
  await bench.press("Set done", "Moreau");
  await bench.press("Pause", "Moreau");
  bench.at("2026-12-18T12:25");
  return bench.press("Log it", "Moreau");
};

const editing = async (bench: Bench) => {
  await begun(bench);
  await bench.press("Pause", "Moreau");
  return also(bench, first(bench, "away-edit:"));
};
const routine = async (bench: Bench) => {
  await done(bench);
  await bench.press("Save as a routine", "Moreau");
  await bench.submit({ name: "Sunday legs" }, "Moreau");
  return bench.press(id("away-routine"), "Moreau", [first(bench)]);
};

/** Moreau's plan with Germaine: two drills, skated from the first. */
const running = async (bench: Bench) => {
  for (const drill of ["2.2s", "1.2s"]) {
    await library(bench);
    await bench.press(id("drill"), "Moreau", [drill]);
    await bench.press(id("add"), "Moreau");
  }
  await more(bench, "plan");
  await bench.press(id("more"), "Moreau", ["players"]);
  await bench.press(id("picked"), "Moreau", ["Moreau"]);
  await bench.press(id("picked"), "Moreau", ["Germaine"]);
  return bench.press("Start", "Moreau");
};

/** Moreau's plan for two, to be shared with Germaine. */
const shareForm = async (bench: Bench) => {
  await planned(bench);
  await more(bench, "plan");
  await bench.press(id("more"), "Moreau", ["adjust"]);
  await bench.submit({ group: "2s" }, "Moreau");
  return bench.press("Share the plan", "Moreau");
};
const sharedPlan = async (bench: Bench) => {
  await shareForm(bench);
  await bench.submit(
    { who: PEOPLE.Germaine.id, note: "Bring a dark sweater" },
    "Moreau",
  );
  return bench.press(id("skate"), "Moreau", [first(bench)]);
};
/** The home of a player whose team has Hone+. */
const plusHome = async (bench: Bench) => {
  await bench.inServer((_, sql) => {
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('ice-owls',1,1)",
    );
  });
  return shownHome(bench);
};
const shownHome = async (bench: Bench) => {
  await home(bench);
  // The answer draws first, so reminders due meanwhile come out after it.
  const shown = bench.out.findLast((out) =>
    JSON.stringify(out.message).includes("More from Hone+"),
  );
  if (!shown) throw new Error("The home did not come out");
  return shown;
};
/** Two games on film: Thursday's with three clips and a sheet, and one a week before. */
const reviewed = async (bench: Bench, net = false) => {
  const picture = Uint8Array.from(atob(still.split(",")[1] ?? ""), (c) =>
    c.charCodeAt(0),
  );
  const number = Number(PEOPLE.Moreau.number);
  const films = [
    {
      job: "film",
      game: "thursday",
      opponent: "Northshore",
      date: "2026-12-17",
      clips: net
        ? [
            ["one", "goalieSet", 724],
            ["two", "steer", 1500],
            ["three", "hold", 2300],
          ]
        : [
            ["one", "support", 724],
            ["two", "finish", 1500],
            ["three", "retrieval", 2300],
          ],
    },
    {
      job: "older",
      game: "tenth",
      opponent: "Hollander",
      date: "2026-12-10",
      clips: [["four", net ? "goalieSet" : "support", 600]],
    },
  ] as const;
  await bench.inServer((_, sql) => {
    for (const { job, game, opponent, date, clips } of films) {
      const at = clock(`${date}T21:00`);
      sql.exec(
        "INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at) VALUES (?, 'ice-owls', ?, ?, 'America/Los_Angeles', ?, '21:00', ?, 'manual', 'final', 0, 0)",
        game,
        at,
        at + 4500,
        date,
        opponent,
      );
      sql.exec(
        "INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active) VALUES (?1,'ice-owls',?2,?2,'own','game','staff','complete',?3,?3,?3,?3+4500,'ice-owls',json_array('name',lower(?4)),'Ice Owls',?4,'home','{}','{}',1)",
        job,
        game,
        at,
        opponent,
      );
      sql.exec(
        "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES(?,?,'Moreau',?)",
        job,
        number,
        net ? 1 : 0,
      );
      for (const [clip, metric, second] of clips) {
        sql.exec(
          "INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires,stills) VALUES(?1,?2,?1,'rink',?3,?3+12,?3+4,95,?4,?5)",
          clip,
          job,
          second,
          at + 864000,
          JSON.stringify([[Number(second) + 4, "l", 0, picture.length]]),
        );
        sql.exec(
          "INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at) VALUES(?,'home',?,1,0.95,?,?)",
          clip,
          metric,
          number,
          Number(second) + 4,
        );
      }
    }
    sql.exec(
      `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, person_id,
         sheet_name, goals, assists, pim, goalie, source, sheet_hash, fetched_at)
       VALUES ('team', 'ice-owls', 'thursday', 'Germaine', 'ice-owls', 'Germaine', 'Germaine', 1, 1, 0, 0, 'upload', 'h', 0)`,
    );
  });
  for (const { job, clips } of films)
    for (const [clip] of clips)
      await (env as unknown as Env).HONE_FILM.put(
        stillsPath(guildId, "ice-owls", job, String(clip)),
        picture,
      );
};
/** The home after the player has seen the film and set a focus from it. */
const reviewedHome = async (bench: Bench) => {
  await reviewed(bench);
  await plusHome(bench);
  await more(bench, "focus");
  await bench.press(id("focus-pick"), "Moreau", [first(bench)]);
  await bench.press("Set my focus", "Moreau");
  return shownHome(bench);
};
const myReview = async (bench: Bench) => {
  await reviewed(bench);
  await plusHome(bench);
  await home(bench);
  return bench.press("Reviews", "Moreau");
};
/** A goalie's home: the view is chosen with Hone+. */
const inNet = async (bench: Bench) => {
  await bench.inServer((_, sql) => {
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('ice-owls',1,1)",
    );
  });
  await reviewed(bench, true);
  await home(bench);
  await bench.press(id("more"), "Moreau", ["drills"]);
  await bench.press(id("position"), "Moreau", ["goalie"]);
  await more(bench, "focus");
  await bench.press(id("focus-pick"), "Moreau", [first(bench)]);
  await bench.press("Set my focus", "Moreau");
  return shownHome(bench);
};
const loggedSkate = async (bench: Bench) => {
  await planned(bench);
  await more(bench, "plan");
  await bench.press(id("more"), "Moreau", ["finish"]);
  await bench.submit({}, "Moreau");
  return bench.press(id("entry"), "Moreau", [first(bench)]);
};

const scenes: Scene[] = [
  scene("Hone+", reviewedHome),
  scene("More from Hone+", reviewedHome),
  scene("My review", myReview),
  scene("Hone+ in the row: A goalie", inNet, club(FRIDAY)),
  scene("Skill plan", async (bench) => {
    await plusHome(bench);
    await bench.press(id("more"), "Moreau", ["drills"]);
    return bench.press(id("more"), "Moreau", ["develop"]);
  }),
  scene("Skill plan: A step picked", async (bench) => {
    await plusHome(bench);
    await bench.press(id("more"), "Moreau", ["drills"]);
    await bench.press(id("more"), "Moreau", ["develop"]);
    return bench.press(id("goal"), "Moreau", ["protect-the-puck"]);
  }),
  scene("No ice coming", home, club(FRIDAY)),
  scene("Set", async (bench) => {
    await home(bench);
    return bench.press("Set for Saturday", "Moreau");
  }),
  scene("Share it", shareForm),
  scene("A shared plan", sharedPlan),
  scene("Saved drills", async (bench) => {
    await opened(bench);
    await bench.press("Save", "Moreau");
    return more(bench, "saved");
  }),
  scene("Build one", async (bench) => {
    await planned(bench);
    await more(bench, "plan");
    await bench.press(id("more"), "Moreau", ["presets"]);
    return bench.press("Build a plan", "Moreau");
  }),
  scene("Adjust the plan", async (bench) => {
    await planned(bench);
    await more(bench, "plan");
    return bench.press(id("more"), "Moreau", ["adjust"]);
  }),
  scene("There is one already", async (bench) => {
    await planned(bench);
    await more(bench, "plan");
    await bench.press(id("more"), "Moreau", ["presets"]);
    await bench.press(id("session"), "Moreau", [first(bench)]);
    return bench.press("Use this plan", "Moreau");
  }),
  scene("A logged session", loggedSkate),
  scene("Saved as a routine", async (bench) => {
    await done(bench);
    await bench.press("Save as a routine", "Moreau");
    return bench.submit({ name: "Sunday legs" }, "Moreau");
  }),
  scene("Off the ice, a workout under way", async (bench) => {
    await begun(bench);
    await home(bench);
    return offTheIce(bench);
  }),
  scene("Log it", async (bench) => {
    await running(bench);
    await bench.press("Done, next drill", "Moreau");
    return bench.press("Log it", "Moreau");
  }),
  scene("On the ice", running),
  scene("The last drill", async (bench) => {
    await running(bench);
    return bench.press("Done, next drill", "Moreau");
  }),
  scene("Roles swapped", async (bench) => {
    await running(bench);
    return bench.press("Swap roles", "Moreau");
  }),
  scene("Changing an exercise", editing),
  scene("Correcting a set", async (bench) => {
    await editing(bench);
    return also(bench, first(bench, "away-dose:"));
  }),
  scene("Adding an exercise", async (bench) => {
    await begun(bench);
    await bench.press("Pause", "Moreau");
    return also(bench, first(bench, "away-insert:"));
  }),
  scene("A routine", routine),
  scene("My routines", async (bench) => {
    await routine(bench);
    return bench.press("Back", "Moreau");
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
      "Moreau",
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
    return bench.press(id("order"), "Moreau");
  }),
  scene("Training log", (bench) => more(bench, "log")),
  scene("The log", async (bench) => {
    await planned(bench);
    await more(bench, "plan");
    await bench.press(id("more"), "Moreau", ["finish"]);
    return bench.submit({}, "Moreau");
  }),
  // Without Saturday's practice: its reminder would be the last message.
  scene("A set", begun, club(FRIDAY)),
  scene("Rest", async (bench) => {
    await begun(bench);
    await bench.press("Set done", "Moreau");
    return bench.press("Set done", "Moreau");
  }),
  scene("Paused", async (bench) => {
    await begun(bench);
    await bench.press("Set done", "Moreau");
    return bench.press("Pause", "Moreau");
  }),
  scene("Done", done),
  scene("Done in part", partDone),
  scene("Workout log", async (bench) => {
    await done(bench);
    return bench.press("Workout log", "Moreau");
  }),
  scene("A logged workout", entry),
  scene("Remove from log", async (bench) => {
    await entry(bench);
    return bench.press("Remove from log", "Moreau");
  }),
  scene("Off the ice", offIce),
  scene("More on this list", async (bench) => {
    await offIce(bench);
    return bench.press("More", "Moreau");
  }),
  scene("A workout", workout),
  scene("An exercise list", async (bench) => {
    await offIce(bench);
    await bench.press("More", "Moreau");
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
    return also(bench, first(bench, "away-search:"));
  }),
  scene("Skills", async (bench) => {
    await offIce(bench);
    await bench.press("More", "Moreau");
    return also(bench, "away-moves:skater.0");
  }),
  scene("A skill", async (bench) => {
    await offIce(bench);
    await bench.press("More", "Moreau");
    await also(bench, "away-moves:skater.0");
    return bench.press(id("away-skill"), "Moreau", ["stride"]);
  }),
  scene("The off-ice plan", async (bench) => {
    await planTaken(bench);
    await home(bench);
    await offTheIce(bench);
    await bench.press("More", "Moreau");
    return also(bench, "away-plan:");
  }),
  scene("Replace the plan", async (bench) => {
    await planTaken(bench);
    await home(bench);
    await offTheIce(bench);
    await also(bench, "away-show:edge-control");
    return bench.press("Add to my plan", "Moreau");
  }),
  scene("Remove an exercise", async (bench) => {
    await editing(bench);
    return also(bench, first(bench, "away-remove-x:"));
  }),
  scene("End without logging", async (bench) => {
    await begun(bench);
    await bench.press("Set done", "Moreau");
    await bench.press("Pause", "Moreau");
    return also(bench, first(bench, "away-end:"));
  }),
  scene("A drill", opened),
  scene("Another part of it", async (bench) => {
    await opened(bench);
    return bench.press(id("part"), "Moreau", ["watch"]);
  }),
  scene("The library", library),
  scene("Search", async (bench) => {
    await library(bench);
    return bench.press(id("search"), "Moreau");
  }),
  scene("Found", (bench) => searched(bench, "pass")),
  scene("Nothing found", (bench) => searched(bench, "", "1s", "Goalie")),
];
export default scenes;
