// Approvals, suspension review and the rulebook warning.
import { pinned } from "./common.mjs";
import {
  button,
  dialog,
  draft,
  people,
  playerRow,
  scene,
  shared,
  sheet,
} from "./gameday.mjs";

const offRoster = { kind: "not-on-roster", hard: false, personId: "p5" };
const withOffRoster = (list) =>
  list.map((p) => (p.id === "p5" ? { ...p, issues: [offRoster] } : p));
const withSuspended = (list) =>
  list.map((p) =>
    p.id === "p2"
      ? {
          ...p,
          suspended: true,
          issues: [
            { kind: "suspended", hard: true, personId: "p2", game: 1, of: 2 },
          ],
        }
      : p,
  );
export async function run(kinds) {
  const phone = kinds.filter((kind) => kind === "phone");
  await scene(
    phone,
    ["needs-you"],
    (_, g) => {
      g.people = withSuspended(people);
      g.eligibility = {
        lineup: [{ kind: "suspended", personId: "p2", game: 1, of: 2 }],
        belowStart: null,
      };
      g.reviews = [
        {
          id: "w1",
          personId: "p6",
          name: "Jonesy",
          minimum: 2,
          openEnded: false,
        },
      ];
      g.reviewDates = Array.from({ length: 15 }, (_, i) =>
        shared.h.clubDate(pinned - i * 86400),
      );
    },
    async ({ page, go, shot }) => {
      await go();
      await page
        .getByRole("button", { name: /notification|needs you|^2$/i })
        .or(page.locator("header button:has(svg.lucide-bell)"))
        .first()
        .click();
      await page.getByText("Suspended player in the lineup").waitFor();
      await shot("needs-you", { selector: "[role=dialog]", pad: 0, fit: true });
    },
  );
  for (const approved of [false, true]) {
    const name = approved ? "approved" : "approve";
    await scene(
      phone,
      [name],
      (_, g) => {
        g.roster = draft();
        g.people = approved
          ? people.map((p) =>
              p.id === "p5"
                ? {
                    ...p,
                    issues: [{ kind: "approved", hard: false, personId: p.id }],
                  }
                : p,
            )
          : withOffRoster(people);
        g.approvals = approved
          ? [
              {
                personId: "p5",
                scope: "game",
                note: "Spare for tonight",
                by: "Hollander",
                at: pinned - 600,
              },
            ]
          : [];
      },
      async ({ page, go, shot, read }) => {
        await read("bench/phone", {
          phone: null,
          discordId: "200000000000000005",
          discordName: "rae",
        });
        await go("/g1", "lineup");
        await playerRow(page, "Germaine").click();
        const form = dialog(page, "Germaine");
        await form.getByRole("link", { name: "Discord" }).waitFor();
        if (approved) {
          await form.getByText(/Approved by Hollander/).waitFor();
        } else {
          await button(form, "Approve").click();
          await form
            .getByLabel("Note, shown to Captains and Alternates")
            .fill("Spare for tonight");
        }
        await form.getByRole("heading", { name: "Germaine" }).click();
        await shot(name, sheet);
      },
    );
  }
  await scene(
    phone,
    ["publish-forfeit"],
    (s, g) => {
      s.gate = {
        hash: "aaaa1111",
        lines: ["Dunlop is suspended · game 1 of 2"],
      };
      g.roster = draft();
      g.people = withSuspended(people);
      g.forfeit = {
        effect: "forfeit",
        games: 2,
        repeat: { ordinal: 2, effect: "playoff-ban", games: 10 },
      };
    },
    async ({ page, go, shot }) => {
      await go("/g1", "lineup");
      await button(page, "Publish lineup").click();
      await page.getByText("Publish anyway?").waitFor();
      await shot("publish-forfeit");
    },
  );
}
