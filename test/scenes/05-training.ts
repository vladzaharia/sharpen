import { stored } from "./bench";
import { club } from "./club";
import type { Scene } from "./scene";

const FRIDAY = "2026-12-18T12:20";
const id = (action: string) => `tm:me:ice-owls:train-${action}`;

const scene = (title: string, act: Parameters<typeof stored>[1]): Scene => ({
  page: "05",
  title,
  ...stored(club(FRIDAY), act),
});
type Bench = Parameters<Parameters<typeof stored>[1]>[0];
/** Next, then Training, then the library. */
const library = async (bench: Bench) => {
  await bench.command("next", [], "Bo");
  await bench.press("tm:me:-:train", "Bo");
  return bench.press(id("more"), "Bo", ["library"]);
};
const opened = async (bench: Bench) => {
  await library(bench);
  return bench.press(id("drill"), "Bo", ["0.1s"]);
};
const searched = async (bench: Bench, query: string) => {
  await library(bench);
  await bench.press(id("search"), "Bo");
  return bench.submit({ query }, "Bo");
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
  await bench.press(id("away-show"), "Bo", ["steady-start"]);
  return bench.press("Start workout", "Bo");
};

const done = async (bench: Bench) => {
  await begun(bench);
  await bench.press("Set done", "Bo");
  await bench.press("Pause", "Bo");
  await bench.press("Log completed sets", "Bo");
  bench.at("2026-12-18T12:42");
  return bench.press(id("away-finish"), "Bo");
};

const scenes: Scene[] = [
  scene("Without Hone+: Training: The morning after", home),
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
    return bench.press(id("complete"), "Bo");
  }),
  scene("A set", begun),
  scene("Rest", async (bench) => {
    await begun(bench);
    return bench.press("Set done", "Bo");
  }),
  scene("Paused", async (bench) => {
    await begun(bench);
    await bench.press("Set done", "Bo");
    return bench.press("Pause", "Bo");
  }),
  scene("Done", done),
  scene("Workout log", async (bench) => {
    await done(bench);
    return bench.press("Workout log", "Bo");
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
  scene("Nothing found", (bench) => searched(bench, "zzzz")),
];
export default scenes;
