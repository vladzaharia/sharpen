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
  return bench.press(id("library"), "Bo");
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

const scenes: Scene[] = [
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
