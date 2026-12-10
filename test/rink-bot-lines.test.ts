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
const SIX = `which it asks every 6 hours ${SPOTS}`;

it("names the systems of the registered packs and says what it asks of each", () => {
  expect(botLines()).toEqual({
    rinkSites:
      "DaySmart Recreation, RecTimes, Bond Sports, UBC Recreation, Showpass, PerfectMind and ActiveNet",
    rinkHourly: `, except DaySmart Recreation, which it asks every hour in Seattle and every 6 hours in Vancouver ${SPOTS}, and every hour for the league games of teams that use Sharpen and, when a manager adds a team, for that team by name; UBC Recreation, ${SIX}; PerfectMind, ${SIX}; ActiveNet, ${SIX}`,
    rinkWaits:
      "After an error from DaySmart Recreation it waits at least an hour before asking for that schedule, those games or that team again. After an error from UBC Recreation it waits at least an hour before asking for that schedule again. After an error from PerfectMind it waits at least an hour before asking for that schedule again. After an error from ActiveNet it waits at least an hour before asking for that schedule again. Vancouver schedules are read every 6 hours.",
  });
});

it("names UBC Recreation and the cadence its pack enforces", () => {
  withPack("test-ubc", ubc.pack);
  const lines = botLines();
  expect(lines.rinkSites).toContain("UBC Recreation");
  expect(lines.rinkHourly).toContain(
    "UBC Recreation, which it asks every 6 hours in Vancouver and every hour in Seattle",
  );
  expect(lines.rinkWaits).toContain("After an error from UBC Recreation");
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
    "ActiveNet, which it asks every 6 hours in Vancouver and every hour in Seattle",
  );
  expect(lines.rinkWaits).toContain("After an error from ActiveNet");
});
