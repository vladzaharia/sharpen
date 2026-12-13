import { registration } from "../player-checks/fixture.mjs";
import { teams } from "./cast.mjs";
import { button, dialog, focus, scene } from "./player-club.mjs";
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
  name: "Rae",
  personId: null,
  numeral: "",
  gameDay: undefined,
  registered: false,
  registration: {
    ...registration,
    name: "Rae",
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
  name: "Kim",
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
    await form.getByLabel("Jersey number").fill("9");
    await form.getByRole("combobox", { name: "Team", exact: true }).click();
    await page.getByRole("option", { name: "Ice Owls" }).click();
    await shot("register", { selector: "[role=dialog]", pad: 0 });
  });
  await open(["profile"], "/profile", {}, async (page, shot) => {
    await page.locator(".profile-teams").waitFor();
    await shot("profile");
  });
  const claims = {
    leagueSuggestions: [
      suggestion("900001", teams.ice, "19"),
      suggestion("900002", teams.barn, "91"),
    ],
  };
  await open(["claim"], "/profile", { me: claims }, async (page, shot) => {
    await focus(page, ".profile-claims");
    await shot("claim", { selector: ".profile-claims" });
  });
  const linked = {
    gameDay: undefined,
    teams: [{ ...teams.ice, logo: null, role: null, numeral: "19" }],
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
  await open(["settings", "test-dm"], "/settings", {}, async (page, shot) => {
    const test = button(page, "Test DM");
    await test.waitFor();
    await shot("settings");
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
