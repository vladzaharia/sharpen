import { registration } from "../player-checks/fixture.mjs";
import { teams } from "./cast.mjs";
import { at, button, focus, kim, scene } from "./player-club.mjs";
import { entries, pageLink, rulebooks } from "./rules-book.mjs";

const rules = {
  groups: Object.values(rulebooks),
  rulebookUrl: rulebooks.league.url,
  entries: entries.map(
    ([
      group,
      key,
      topic,
      title,
      body,
      citation,
      page,
      decides,
      overrides,
      source,
    ]) => ({
      key,
      rule_set_id: rulebooks[group].id,
      topic,
      title,
      body,
      source:
        group === "usah"
          ? `USAH ${citation.split(", p.")[0]}`
          : `KHL rules p.${page}`,
      url: pageLink(group, page, source),
      leagueDecides: decides,
      replaces: overrides ? `USAH ${overrides}` : null,
    }),
  ),
};

const player = {
  name: "Germaine",
  personId: null,
  numeral: "",
  gameDay: undefined,
  registered: false,
  registration: {
    ...registration,
    name: "Germaine",
    number: "",
    hollow: null,
    teamId: null,
    teams: [teams.barn, teams.ice],
  },
  teams: [],
  stats: [],
  nextGame: null,
  kind: null,
  positions: [],
  skates: undefined,
};

const suggestion = (id, team, numeral) => ({
  target: `league:1:${id}`,
  teamName: team.name,
  name: "Hollander",
  numeral,
  league: rulebooks.league.title.replace(/ guidelines$/, ""),
  logo: null,
  color: team.color,
  claimed: false,
  contested: false,
});

export async function run(browser, kinds) {
  if (!kinds.includes("phone")) return;
  const open = (names, path, options, visit) =>
    scene(browser, "phone", names, path, options, visit);
  await open(["register"], "/profile", { me: player }, async (page, shot) => {
    await button(page, "Register").click();
    await page.getByLabel("Number", { exact: true }).fill("00");
    await page.getByRole("combobox", { name: "Team", exact: true }).click();
    await page.getByRole("option", { name: "Ice Owls" }).click();
    await shot("register");
  });
  await open(["profile"], "/profile", {}, async (page, shot) => {
    await button(page, "Share my card").waitFor();
    await shot("profile");
  });
  const second = { ...teams.barn, role: null, numeral: "91" };
  const both = {
    ...kim,
    teams: [...kim.teams, second],
    registration: {
      ...kim.registration,
      memberships: [...kim.registration.memberships, second],
    },
    stats: [
      ...kim.stats,
      {
        teamId: second.id,
        teamName: second.name,
        line: {
          ...kim.stats[0].line,
          games: 4,
          goals: 1,
          assists: 2,
          points: 3,
          pim: 0,
        },
        reliability: { answered: 4, of: 4, noShows: 0, played: 4 },
      },
    ],
  };
  await open(["team-stats"], "/profile", { me: both }, async (page, shot) => {
    await button(page, "Season").click();
    await page.getByText("All teams", { exact: true }).waitFor();
    await page.waitForTimeout(600);
    await shot("team-stats");
  });
  const claims = {
    leagueSuggestions: [
      suggestion("900001", teams.ice, "24"),
      suggestion("900002", teams.barn, "91"),
    ],
  };
  await open(["claim"], "/profile", { me: claims }, async (page, shot) => {
    await focus(page, ".stride-claims");
    await shot("claim", { selector: ".stride-claims" });
  });
  const linked = {
    gameDay: undefined,
    teams: [{ ...teams.ice, logo: null, role: null, numeral: "24" }],
    accessAsks: [
      {
        teamId: teams.ice.id,
        teamName: teams.ice.name,
        logo: null,
        asked: false,
      },
    ],
  };
  await open(
    ["claim-no-access"],
    "/profile",
    { me: linked },
    async (page, shot) => {
      await button(page, "Request Discord role").waitFor();
      const teamList = page.getByRole("list", { name: "Teams" });
      await focus(page, 'role=list[name="Teams"]');
      const heading = await page
        .getByRole("heading", { name: "Teams", exact: true })
        .boundingBox();
      const list = await teamList.boundingBox();
      await shot("claim-no-access", {
        clip: {
          x: 0,
          y: heading.y - 12,
          width: 390,
          height: Math.ceil(list.y + list.height - heading.y) + 24,
        },
      });
    },
  );
  const prefs = { ...kim.prefs, subAvailableUntil: at("2026-12-17", "22:00") };
  await open(
    ["availability"],
    "",
    { me: { prefs }, search: "&side=sub-requests" },
    async (page, shot) => {
      await page.getByText("Available to sub").first().click();
      await page
        .getByText("Available to sub", { exact: true })
        .last()
        .waitFor();
      await page.waitForTimeout(600);
      await shot("availability", {
        selector: "[role=dialog]",
        pad: 0,
        fit: true,
      });
    },
  );
  await open(["positions"], "/profile", {}, async (page, shot) => {
    await page.getByRole("link", { name: "Edit", exact: true }).click();
    await page.getByRole("button", { name: /^Positions/ }).click();
    await page.getByRole("heading", { name: "Positions" }).waitFor();
    await shot("positions", { selector: "[role=dialog]", pad: 0 });
  });
  await open(["settings"], "/settings", {}, async (page, shot) => {
    await page.getByRole("link", { name: /^Discord reminders/ }).waitFor();
    await shot("settings");
  });
  await open(
    ["test-dm"],
    "",
    { search: "&side=reminders" },
    async (page, shot) => {
      await button(page, "Send me a test DM").waitFor();
      await shot("test-dm", {
        selector: "[role=dialog]",
        pad: 0,
        fit: true,
      });
    },
  );
  await open(["rules"], "/rules", { rules }, async (page, shot) => {
    await page.getByText("Penalties", { exact: true }).first().waitFor();
    await shot("rules");
  });
}
