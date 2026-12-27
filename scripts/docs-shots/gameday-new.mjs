// Lineups, timing, waitlists, players, suspensions and published rules.
import { roster } from "./cast.mjs";
import { guildId, origin, pinned } from "./common.mjs";
import { button, draft, people, scene, shared, team } from "./gameday.mjs";
import { gameTools } from "./gameday-tools.mjs";
import { rulebooks, topics, viewEntries } from "./rules-book.mjs";

const entry = (group, key, topic, title, body, over = {}) => ({
  rule_set_id: group === "league" ? "set1" : "set2",
  key,
  topic,
  title,
  body,
  citation: group === "league" ? "Guidelines, p.4" : "401(b), p.83",
  page: 4,
  league_decides: 0,
  overrides: null,
  sort: 1,
  seed_title: title,
  seed_body: body,
  version: 1,
  group,
  edited: false,
  url: `https://example.test/${group}.pdf#page=4`,
  replaces: null,
  ...over,
});
const rulesView = {
  sets: [],
  league: rulebooks.league,
  usah: rulebooks.usah,
  groups: [rulebooks.league, rulebooks.usah],
  topics,
  entries: viewEntries(entry),
  values: [],
  canEdit: false,
  canBind: false,
  csrf: "csrf",
  guildId,
};
const suspended = (personId, game, of) => ({
  kind: "suspended",
  hard: true,
  personId,
  game,
  of,
});
const withIssues = (list) =>
  list.map((p) =>
    p.id === "p6"
      ? { ...p, suspended: true, issues: [suspended("p6", 2, 3)] }
      : p.id === "p10"
        ? { ...p, suspended: true, issues: [suspended("p10", 1, 1)] }
        : p,
  );
const gate = {
  hash: "aaaa1111",
  lines: [
    "Jonesy is suspended · game 2 of 3",
    "Conway is suspended · game 1 of 1",
  ],
};

const waitlist = ["p10", "p11", "p6"];
function waiting(g) {
  const skaters = g.answers.filter(
    (a) => a.personId !== "p12" && !waitlist.includes(a.personId),
  );
  const seated = [...skaters.map((a) => a.personId), "p12"];
  const row = (personId, i, waiting = false) => {
    const [, name, numeral, [position]] = roster.find(
      ([id]) => id === personId,
    );
    return {
      personId,
      name,
      numeral,
      position,
      sub: false,
      late: false,
      leavesEarly: false,
      ...(waiting ? { place: i + 1 } : {}),
    };
  };
  const index = [...seated, ...waitlist];
  return {
    game: g.id,
    whoIsIn: {
      header: { skaters: { in: skaters.length, max: 8 }, goalies: 1 },
      groups: [
        { key: "goalies", rows: [row("p12")] },
        { key: "any", rows: skaters.map(({ personId }) => row(personId)) },
        { key: "waitlist", rows: waitlist.map((id, i) => row(id, i, true)) },
      ],
      gap: null,
      duties: [],
      viewerIsSub: false,
    },
    bench: {
      skaters: { in: skaters.length, max: 8 },
      goalies: { in: 1, max: null },
    },
    may: Object.fromEntries(
      index.map((id) => {
        const n = waitlist.indexOf(id);
        return [
          id,
          {
            moveIn: n >= 0,
            toWaitlist: false,
            moveUp: n > 0,
            moveDown: n >= 0 && n < waitlist.length - 1,
          },
        ];
      }),
    ),
    answered: Object.fromEntries(
      index.map((id, i) => [
        id,
        { version: 1, at: pinned - (index.length - i) * 3600 },
      ]),
    ),
  };
}

const players = [
  ...roster,
  ["p13", "Mendoza", "22", ["C"], "player"],
  ["p14", "Wu", "16", ["C"], "player"],
].map(([personId, name, number, positions, rank]) => ({
  personId,
  name,
  number,
  positions,
  rank,
  hasContact: personId !== "p14",
  removable: personId === "p14",
  suspended: personId === "p6" || personId === "p10",
}));
const match = (gameId, date, opponent, state = null, version = 0) => ({
  gameId,
  date,
  opponent,
  state,
  version,
});
const discipline = {
  teamId: team.id,
  open: [
    {
      id: "s1",
      personId: "p6",
      name: "Jonesy",
      onDate: "2026-12-03",
      games: 3,
      openEnded: false,
      served: 1,
      remaining: 2,
      appealSentOn: null,
      appealDeadline: "2026-12-19",
      version: 1,
      canAppeal: true,
      canMark: true,
      matches: [
        match("m0", "2026-12-07", "Fog Hawks", "not-served", 1),
        match("m1", "2026-12-10", "Lakers", "served", 1),
        match("m2", "2026-12-13", "Wolves", "league-decides", 1),
      ],
    },
    {
      id: "s2",
      personId: "p10",
      name: "Conway",
      onDate: "2026-12-10",
      games: 1,
      openEnded: false,
      served: 0,
      remaining: 1,
      appealSentOn: "2026-12-11",
      appealDeadline: "2026-12-17",
      version: 1,
      canAppeal: false,
      canMark: true,
      matches: [match("m2", "2026-12-13", "Wolves", "not-served", 1)],
    },
  ],
};

async function lineups(kinds, phone) {
  await scene(phone, ["rink"], null, async ({ go, page, shot }) => {
    await go("/g1", "lineup");
    await page.getByText("Line 2").first().waitFor();
    await shot("rink");
  });
  await scene(
    kinds,
    ["lineup", "draft"],
    (_, g) => {
      g.roster = draft();
    },
    async ({ go, page, shot, kind }) => {
      await go("/g1", "lineup");
      await button(page, "Publish lineup").waitFor();
      await shot(kind === "desktop" ? "lineup" : "draft");
    },
  );
  await scene(
    phone,
    ["eligibility", "eligibility-publish"],
    (s, g) => {
      s.gate = gate;
      g.roster = draft();
      g.people = withIssues(people);
    },
    async ({ go, page, shot }) => {
      await go("/g1", "lineup");
      await page.getByRole("button", { name: /^Issues/ }).click();
      await page.getByText("Suspended · 2 of 3").waitFor();
      // Cut to the list the guide speaks of, without the app's bars around it.
      const from = await button(page, "Nudge 1 player").boundingBox();
      const to = await page.getByText("Suspended · 1 of 1").boundingBox();
      const top = from.y - 16;
      await shot("eligibility", {
        clip: { x: 0, y: top, width: 390, height: to.y + to.height + 8 - top },
      });
      await button(page, "Publish lineup").click();
      await page.getByText("Publish anyway?").waitFor();
      await shot("eligibility-publish");
    },
  );
  await scene(
    phone,
    ["eligibility-roll-call"],
    (_, g) => {
      g.people = withIssues(people);
    },
    async ({ go, page, shot }) => {
      await go("/g1", "roll");
      await page.getByText("Jonesy", { exact: true }).first().click();
      await page.getByText("Jonesy is suspended").waitFor();
      await shot("eligibility-roll-call");
    },
  );
  await scene(
    phone,
    ["waitlist"],
    (_, g) => {
      g.roster = draft();
      g.roster.slots = g.roster.slots.filter(
        (slot) => !waitlist.includes(slot.personId),
      );
      for (const a of g.answers) a.waiting = waitlist.includes(a.personId);
    },
    async ({ go, page, shot, read, server }) => {
      await read("bench/waitlist", waiting(server.games[0]));
      await go("/g1", "lineup");
      await page.getByRole("button", { name: /^Waitlist/ }).click();
      await page.getByRole("heading", { name: /^Skaters/ }).waitFor();
      await shot("waitlist");
    },
  );
  await scene(
    phone,
    ["lineup-notes"],
    (_, g) => {
      Object.assign(
        g.answers.find((p) => p.personId === "p2"),
        { timing: "early", note: "Leaving at 10:30" },
      );
      Object.assign(
        g.answers.find((p) => p.personId === "p3"),
        {
          timing: "late",
          runningLateAt: pinned - 60,
          runningLateMinutes: 10,
          note: "Parking",
        },
      );
    },
    async ({ go, page, shot }) => {
      await go("/g1", "lineup");
      await page.getByText("Line 2").first().waitFor();
      await shot("lineup-notes");
    },
  );
}

async function contacts(kinds, phone) {
  await scene(
    kinds,
    ["players", "remove-player"],
    null,
    async ({ page, go, shot, read, kind }) => {
      await read("players", {
        team,
        teams: [team],
        count: players.length,
        groups: ["C", "W", "D", "G"].map((position) => ({
          kind: position === "G" ? "goalie" : "skater",
          position,
          players: players
            .filter((p) => p.positions[0] === position)
            .map((p) => ({
              ...p,
              known: { discord: p.name, league: null, missing: null },
            })),
        })),
      });
      // Wu was added by hand, so the league keeps no numbers for them.
      await page.route(`${origin}/api/player/players/**`, (route) =>
        route.fulfill({ status: 404, json: { error: "Not found" } }),
      );
      await read("discipline", discipline);
      await read("bench/reliability", {
        personId: "p14",
        reliability: { answered: 0, of: 0, noShows: 0, played: 0 },
      });
      await go("/team/players");
      await page.getByText("Add player").waitFor();
      await shot("players");
      if (kind !== "phone") return;
      await page.getByText("Wu", { exact: true }).last().click();
      await page.getByText("Remove from team").click();
      await page.getByText("Remove Wu from the team?").waitFor();
      await shot("remove-player");
    },
  );
  await scene(
    kinds,
    ["suspensions"],
    null,
    async ({ page, go, shot, read }) => {
      await read("discipline", discipline);
      await go("/team/discipline");
      await page.getByText("Record appeal").waitFor();
      await shot("suspensions");
    },
  );
  await scene(phone, ["rules"], null, async ({ page, go, shot, read }) => {
    await read("rules", rulesView);
    await go("/team/rules");
    await page.getByText("Read the rule").waitFor();
    await shot("rules");
  });
}
async function seasonGoals(kinds) {
  await scene(
    kinds,
    ["season-goals"],
    (s) => {
      s.goals = "three";
    },
    async ({ go, shot, page }) => {
      await go("/team/goals");
      await page.getByText("Pucks deep").waitFor();
      await shot("season-goals");
    },
  );
}
export async function run(kinds) {
  const phone = kinds.filter((kind) => kind === "phone");
  try {
    await lineups(kinds, phone);
    await contacts(kinds, phone);
    await gameTools(phone);
    await seasonGoals(kinds);
  } finally {
    await shared.h.browser.close();
  }
}
