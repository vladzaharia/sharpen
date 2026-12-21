import { afterEach, expect, it } from "vitest";
import { botLines } from "../src/stick-puck/adapters/index";
import { registerForTests } from "../src/stick-puck/testing";
import type { Pack } from "../src/stick-puck/types";
import activenet from "./fixtures/stick-puck/activenet/contract";
import showpass from "./fixtures/stick-puck/showpass/contract";
import ubc from "./fixtures/stick-puck/ubc/contract";

let undo = () => {};
afterEach(() => undo());

const withPack = (id: string, pack: Pack | undefined) => {
  if (!pack) throw new Error("fixture without a pack");
  undo = registerForTests({ packs: [{ ...pack, id }], adapters: [] });
};

const SPOTS = "for the spots left in each session";

it("names the systems of the registered packs and says what it asks of each", () => {
  expect(botLines()).toEqual({
    rinkSites:
      "DaySmart Recreation, RecTimes, Bond Sports, UBC Recreation, Showpass, PerfectMind, ActiveNet and WooCommerce",
    rinkHourly: `, except DaySmart Recreation, which it asks every hour in Seattle ${SPOTS}, and every hour for the league games of teams that use Sharpen and, when a manager adds a team, for that team by name`,
    rinkWaits:
      "After an error from DaySmart Recreation it waits at least an hour before asking for that schedule, those games or that team again. After an error from UBC Recreation, PerfectMind or ActiveNet it waits at least an hour before asking for that schedule again.",
  });
});

it("names each site once in the cadence and at most once in the waits", () => {
  const { rinkSites, rinkHourly, rinkWaits } = botLines();
  const count = (text: string, name: string) => text.split(name).length - 1;
  for (const name of rinkSites.split(/, | and /)) {
    expect(count(rinkHourly, name)).toBeLessThanOrEqual(1);
    expect(count(rinkWaits, name)).toBeLessThanOrEqual(1);
  }
  expect(rinkWaits).not.toContain("Vancouver schedules");
});

it("names UBC Recreation and the cadence its pack enforces", () => {
  withPack("test-ubc", ubc.pack);
  const lines = botLines();
  expect(lines.rinkSites).toContain("UBC Recreation");
  expect(lines.rinkHourly).toContain(
    "UBC Recreation, which it asks every hour in Seattle",
  );
  expect(lines.rinkWaits).toContain("UBC Recreation");
});

it("names Showpass once a pack uses it, with no hourly ask for it", () => {
  withPack("test-showpass", showpass.pack);
  const lines = botLines();
  expect(lines.rinkSites).toContain("Showpass");
  expect(lines.rinkHourly).not.toContain("Showpass");
  expect(lines.rinkWaits).not.toContain("Showpass");
});

it("names ActiveNet once a pack uses it, with its cadence and its wait", () => {
  withPack("test-activenet", activenet.pack);
  const lines = botLines();
  expect(lines.rinkSites).toContain("ActiveNet");
  expect(lines.rinkHourly).toContain(
    "ActiveNet, which it asks every hour in Seattle",
  );
  expect(lines.rinkWaits).toContain("ActiveNet");
});
