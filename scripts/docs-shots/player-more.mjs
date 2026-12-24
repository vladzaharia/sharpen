import { openAccount } from "../account-controls.mjs";
import { registration } from "../player-checks/fixture.mjs";
import { teams } from "./cast.mjs";
import { at, button, dialog, focus, kim, scene } from "./player-club.mjs";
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
    const form = dialog(page);
    await form.getByLabel("Number", { exact: true }).fill("9");
    await form.getByRole("combobox", { name: "Team", exact: true }).click();
    await page.getByRole("option", { name: "Ice Owls" }).click();
    await shot("register", { selector: "[role=dialog]", pad: 0 });
  });
  await open(["profile"], "/profile", {}, async (page, shot) => {
    await button(page, "Edit").waitFor();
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
    await button(page, "All teams").click();
    const select = dialog(page);
    await select.getByText("4 games · 1 goal · 2 assists · 3 points").waitFor();
    await shot("team-stats", { selector: "[role=dialog]", pad: 0 });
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
      await focus(page, ".profile-teams");
      await shot("claim-no-access", { selector: ".profile-teams" });
    },
  );
  const prefs = { ...kim.prefs, subAvailableUntil: at("2026-12-17", "22:00") };
  await open(
    ["availability"],
    "/settings",
    { me: { prefs } },
    async (page, shot) => {
      await page.getByText(/can see your availability\./).waitFor();
      const panel = await openAccount(page);
      await panel
        .getByRole("switch", { name: "Available to sub", checked: true })
        .waitFor();
      await shot("availability", {
        selector: "[role=dialog]",
        pad: 0,
      });
    },
  );
  await open(["positions"], "/settings", {}, async (page, shot) => {
    await button(page, "Edit positions").click();
    await dialog(page).getByRole("combobox", { name: "Center" }).waitFor();
    await shot("positions", { selector: "[role=dialog]", pad: 0 });
  });
  await open(["settings", "test-dm"], "/settings", {}, async (page, shot) => {
    await button(page, "Edit positions").waitFor();
    await shot("settings");
    const test = button(page, "Send me a test DM");
    await test.waitFor();
    const selector = ".settings-panel:has([name=reminders])";
    await focus(page, selector);
    await shot("test-dm", { selector });
    await test.click();
    await page.getByText("Test DM sent", { exact: true }).waitFor();
  });
  await open(["rules"], "/rules", { rules }, async (page, shot) => {
    await page
      .getByText("Captains and Alternates", { exact: true })
      .first()
      .waitFor();
    await shot("rules");
  });
}
