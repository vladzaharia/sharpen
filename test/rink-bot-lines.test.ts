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

it("names the systems of the registered packs and says what it asks of each", () => {
  expect(botLines()).toEqual({
    rinkSites: "DaySmart Recreation, RecTimes and Bond Sports",
    rinkHourly:
      ", except DaySmart Recreation, which it asks every hour for the spots left in each session, for the league games of teams that use Sharpen, and, when a manager adds a team, for that team by name",
    rinkWaits:
      "After an error from DaySmart Recreation it waits at least an hour before asking for that schedule, those games or that team again.",
  });
});

it("names a system only once a pack uses it", () => {
  expect(botLines().rinkSites).not.toContain("UBC Recreation");
  withPack("test-ubc", ubc.pack);
  const lines = botLines();
  expect(lines.rinkSites).toContain("UBC Recreation");
  expect(lines.rinkSites).not.toContain("Showpass");
  expect(lines.rinkHourly).toContain(
    "UBC Recreation, which it asks every hour",
  );
  expect(lines.rinkWaits).toContain("After an error from UBC Recreation");
  undo();
  expect(botLines().rinkSites).not.toContain("UBC Recreation");
});

it("names Showpass once a pack uses it, with no hourly ask for it", () => {
  expect(botLines().rinkSites).not.toContain("Showpass");
  withPack("test-showpass", showpass.pack);
  const lines = botLines();
  expect(lines.rinkSites).toContain("Showpass");
  expect(lines.rinkHourly).not.toContain("Showpass");
  expect(lines.rinkWaits).not.toContain("Showpass");
});

it("names ActiveNet once a pack uses it, with its hourly ask and its wait", () => {
  expect(botLines().rinkSites).not.toContain("ActiveNet");
  withPack("test-activenet", activenet.pack);
  const lines = botLines();
  expect(lines.rinkSites).toContain("ActiveNet");
  expect(lines.rinkHourly).toContain("ActiveNet, which it asks every hour");
  expect(lines.rinkWaits).toContain("After an error from ActiveNet");
});
