// Requests, placement and publication are separate actions.
import { pinned } from "./common.mjs";
import {
  arrived,
  button,
  dialog,
  people,
  playerRow,
  scene,
  shared,
} from "./gameday.mjs";

const subs = [
  ["s1", "G", "Gaffney", "6"],
  ["s2", "G", "Belchior", "35"],
  ["s3", "C", "Crosby", "87"],
  ["s4", "C", "Gretzky", "99"],
  ["s5", "W", "Reilly", "68"],
  ["s6", "W", "Hall", "9"],
  ["s7", "D", "Portman", "21"],
].map(([personId, position, name, numeral], i, list) => ({
  personId,
  position,
  name,
  numeral,
  place: list.slice(0, i).filter(([, p]) => p === position).length + 1,
}));
const candidates = subs
  .filter((p) => p.position === "G")
  .map(({ personId, name, position }) => ({
    personId,
    name,
    position,
    source: "team",
    off: false,
    clash: false,
    ...(personId === "s1" && { availableUntil: pinned + 72 * 60 }),
  }));
const data = (s, find) => ({
  version: 4,
  list: subs,
  addable: [
    { personId: "x1", name: "Germaine", numeral: "00", positions: ["D"] },
  ],
  candidates: { skater: [], goalie: find ? candidates : [] },
  asks: [],
  now: s.now,
  game: find ? { startsAt: s.games[0].startsAt, scheduled: true } : null,
});

function withdraw(g, personId) {
  const place = g.roster.slots.find((p) => p.personId === personId);
  place.personId = null;
  place.vacatedBy = personId;
  g.roster.staged = 1;
  g.answers.find((p) => p.personId === personId).status = "out";
}
function goalieOut(s, g) {
  s.now = pinned + 4 * 60;
  withdraw(g, "p12");
  g.alerts = [shared.h.alert("a1", "goalie-out", { personId: "p12" })];
  arrived(s);
}

export async function run(kinds) {
  const phone = kinds.filter((kind) => kind === "phone");
  await scene(
    kinds,
    ["subs"],
    null,
    async ({ page, go, read, server, kind, shot }) => {
      await read("bench/subs", data(server, false));
      await go("/team/subs");
      if (kind === "desktop") {
        await page
          .getByText("Germaine")
          .or(page.getByRole("button", { name: "Add sub" }))
          .first()
          .click();
        await page.getByText("Germaine").click();
        await page
          .locator("span")
          .getByText("Defense", { exact: true })
          .last()
          .dispatchEvent("click");
        await page.getByRole("button", { name: /^Add Germaine/ }).waitFor();
      } else await page.getByText("Belchior").waitFor();
      await shot("subs");
    },
  );
  await scene(
    kinds,
    ["goalie-out", "find-sub"],
    goalieOut,
    async ({ page, go, read, shot, kind, server }) => {
      await read("bench/subs", data(server, true));
      await go();
      await page.getByText("No goalie").waitFor();
      if (kind === "phone") await shot("goalie-out");
      await page.getByText("Find goalie", { exact: true }).click();
      await page
        .getByText(/^Ask (all \d+|\d+ (team subs?|from .+))$/)
        .waitFor();
      await shot("find-sub");
    },
  );
  await scene(
    phone,
    ["accepted", "pending"],
    (s, g) => {
      goalieOut(s, g);
      g.alerts = [];
      // Goldberg is out and Gaffney is waiting for a place. Both differ from the published lineup.
      g.roster.staged = 2;
      g.roster.slots.push({
        slot: "UN1",
        personId: "s1",
        position: "G",
        locked: false,
      });
      g.answers.push({
        personId: "s1",
        status: "in",
        sub: { kind: "goalie", position: null },
      });
      g.people = [
        ...people,
        {
          id: "s1",
          name: "Gaffney",
          number: "6",
          discordId: "200000000000000030",
          issues: [],
        },
      ];
    },
    async ({ page, go, shot }) => {
      await go();
      await page.getByText("Gaffney is in").waitFor();
      await shot("accepted");
      await go("/g1", "lineup");
      await button(page, "Update lineup").waitFor();
      await shot("pending");
    },
  );
  await scene(
    phone,
    ["late-out"],
    (_, g) => {
      withdraw(g, "p2");
      g.alerts = [
        shared.h.alert("a1", "late-out", {
          slot: "L1W1",
          personId: "p2",
          suggest: { slot: "L1W1", personId: "p11", revision: 3 },
        }),
      ];
    },
    async ({ page, go, shot }) => {
      await go("/g1", "lineup");
      await page.getByText("Move Braden up").waitFor();
      await shot("late-out");
    },
  );
  await scene(
    kinds,
    ["changed-by-others"],
    (s, g, kind) => {
      s.shown.set(g.id, structuredClone(g));
      if (kind === "desktop") {
        // Dolo swapped the wings after Hollander opened the lineup.
        const [sam, moe] = ["L1W1", "L1W2"].map((slot) =>
          g.roster.slots.find((row) => row.slot === slot),
        );
        [sam.personId, moe.personId] = [moe.personId, sam.personId];
        g.roster.revision++;
        g.roster.staged = 2;
        s.action = async (route, op) => {
          if (op.action !== "roster-move") return;
          s.shown.delete(g.id);
          await route.fulfill({
            json: {
              conflict: { current: g.roster, by: "Dolo", at: pinned },
              revision: s.revision,
            },
          });
        };
        return;
      }
      const answer = g.answers.find((p) => p.personId === "p5");
      answer.by = "Dolo";
      answer.version++;
    },
    async ({ page, go, shot, kind }) => {
      await go("/g1", "lineup");
      await playerRow(page, "Germaine").click();
      if (kind === "desktop")
        await button(page, "Line 1, center, swap with Hollander").click();
      else
        await dialog(page, "Germaine")
          .getByText("Maybe", { exact: true })
          .click();
      if (kind === "desktop") {
        await page.getByText(/Dolo changed the lineup/).waitFor();
        return shot("changed-by-others");
      }
      const line = page.locator(".rally-roll__meanwhile");
      await line.getByText(/Dolo answered in/i).waitFor();
      await page.keyboard.press("Escape");
      await dialog(page, "Germaine").waitFor({ state: "hidden" });
      await line.evaluate((node) => node.scrollIntoView({ block: "center" }));
      await page.waitForTimeout(600);
      await shot("changed-by-others");
    },
  );
}
