// Requests, placement and publication are separate actions.
import { pinned } from "./common.mjs";
import {
  arrived,
  button,
  dialog,
  people,
  scene,
  shared,
  sheet,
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
  addable: [{ personId: "x1", name: "Nils", numeral: "21", positions: ["D"] }],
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
      await button(page, "Add sub").waitFor();
      if (kind === "desktop") {
        await button(page, "Add sub").click();
        const add = dialog(page, "Add sub");
        await add.getByLabel("Name or number").fill("21");
        await add.getByText("Nils").click();
        const sub = dialog(page, "Nils");
        await button(sub, "Defense").click();
        await sub.getByRole("button", { name: /^Add Nils as/ }).waitFor();
        await shot("subs", sheet);
      } else {
        await page.locator(".gd-sub-name", { hasText: "Belchior" }).click();
        await shot("subs", {
          selector: ".gd-subs .gd-section:has(.gd-sub-moves)",
          pad: 0,
        });
      }
    },
  );
  await scene(
    kinds,
    ["goalie-out", "find-sub"],
    goalieOut,
    async ({ page, go, read, shot, kind, server }) => {
      await read("bench/subs", data(server, true));
      await go();
      const find = page.getByRole("link", { name: "Find goalie" });
      await find.waitFor();
      if (kind === "phone") {
        await page.getByRole("heading", { name: "Goalie out" }).waitFor();
        await shot("goalie-out");
      }
      await find.click();
      const ask = dialog(page, "Find goalie");
      await button(ask, "Start asking").waitFor();
      await ask.getByText(/^Gaffney/).waitFor();
      if (kind === "desktop") await button(ask, "Ask in order").click();
      await shot("find-sub", sheet);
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
      const place = button(page, "Place in goal, Gaffney");
      await place.waitFor();
      await shot("accepted");
      await place.click();
      await page.getByText("Lineup update needed", { exact: false }).waitFor();
      await page.getByRole("link", { name: "Review lineup" }).click();
      const update = button(page, "Update lineup");
      await update.and(page.locator(":enabled")).waitFor();
      await shared.h.row({ page }, "Gaffney").waitFor();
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
      const selector = ".player-section:has(.gd-alert)";
      await page
        .locator(selector)
        .evaluate((el) => el.scrollIntoView({ block: "center" }));
      await shot("late-out", { selector });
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
      await shared.h.row({ page }, "Germaine").click();
      if (kind === "desktop")
        await dialog(page, "Germaine").getByLabel("Slot").selectOption("L1C");
      else await button(dialog(page, "Germaine"), "Maybe").click();
      await page.locator(".conflict-line").waitFor();
      await page.keyboard.press("Escape");
      await button(page, "Review").click();
      await dialog(page, "Changed by others")
        .getByText(
          kind === "desktop" ? /Dolo changed the lineup/ : /Dolo answered in/i,
        )
        .waitFor();
      await shot("changed-by-others", sheet);
    },
  );
}
