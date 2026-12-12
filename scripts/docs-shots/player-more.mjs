import { fixtureMedia } from "../browser-media.mjs";
import {
  mePayload,
  mockPlayer,
  playerUrl,
  RULES,
} from "../player-checks/fixture.mjs";
import { capture, contextOptions, origin } from "./common.mjs";
import { renamed } from "./player.mjs";
import { entries, pageLink, rulebooks } from "./rules-book.mjs";

/** Thursday, December 17, 2026, 8:48 PM in Los Angeles: the pinned clock of every shot. */
const week = Date.UTC(2026, 11, 18, 4, 48, 0) / 1000;

const stats = [
  {
    teamId: "t1",
    teamName: "Ice Owls",
    line: {
      games: 12,
      goals: 8,
      assists: 10,
      points: 18,
      goalieGames: 0,
      saves: 0,
      shotsAgainst: 0,
      goalsAgainst: 0,
      savePct: null,
      shutouts: 0,
      pim: 6,
    },
    reliability: { answered: 12, of: 12, noShows: 0, played: 12 },
  },
];

const suggestion = (target, name, numeral, teamName, league) => ({
  target,
  name,
  numeral,
  teamName,
  league,
  logo: null,
  claimed: false,
  contested: false,
});

export async function run(browser, kinds) {
  for (const kind of kinds) {
    const open = async (initial = {}) => {
      const context = await browser.newContext(contextOptions(kind));
      await context.clock.install({ time: week * 1000 });
      const page = await context.newPage();
      await fixtureMedia(page);
      await mockPlayer(renamed(page), origin, { now: week, ...initial });
      return { page, context };
    };
    const go = async (t, path, ready) => {
      await t.page.goto(playerUrl(origin, path), {
        waitUntil: "domcontentloaded",
      });
      await t.page.waitForSelector(ready, { timeout: 15000 });
      await t.page.waitForTimeout(1500);
    };
    // Rules
    {
      // The rulebook the server ships, in the order the player lists it.
      RULES.splice(
        0,
        RULES.length,
        ...entries.map(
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
      );
      const t = await open({ ruleGroups: Object.values(rulebooks) });
      await go(t, "/rules", "text=Captains and Alternates");
      await capture(t.page, `player-rules-${kind}`, {});
      await t.context.close();
    }
    // Claim
    {
      const t = await open({
        meFields: {
          stats,
          leagueSuggestions: [
            suggestion(
              "league:1:900001",
              "Kim",
              "19",
              "Ice Owls",
              "Kraken Hockey League",
            ),
            suggestion(
              "league:1:900002",
              "Kim",
              "91",
              "Barn Owls",
              "Kraken Hockey League",
            ),
          ],
          accessAsks: [],
        },
      });
      await go(t, "/profile", ".claim-row");
      await capture(t.page, `player-claim-${kind}`, {
        selector: ".profile-panel:has(.claims)",
      });
      await t.context.close();
    }
    // Optional Discord role
    {
      const t = await open({
        meFields: {
          stats,
          leagueSuggestions: [],
          accessAsks: [
            { teamId: "t2", teamName: "Barn Owls", logo: null, asked: false },
          ],
        },
      });
      await go(t, "/profile", 'button:has-text("Request Discord role")');
      await capture(t.page, `player-claim-no-access-${kind}`, {
        selector: ".profile-teams",
      });
      await t.context.close();
    }
    // Test DM
    {
      const t = await open({ meFields: {} });
      await go(t, "/settings", "button:has-text('Test DM')");
      const button = t.page.getByRole("button", {
        name: "Test DM",
        exact: true,
      });
      await button.scrollIntoViewIfNeeded();
      await button.click();
      await t.page.getByText("Test DM sent", { exact: true }).waitFor();
      await t.page.evaluate(() => {
        const el = [...document.querySelectorAll("button")].find(
          (b) => b.textContent === "Test DM",
        );
        let node = el.parentElement;
        while (node && node.scrollHeight <= node.clientHeight)
          node = node.parentElement;
        const top = el.getBoundingClientRect().top;
        (node === document.documentElement || node === document.body
          ? window
          : node
        ).scrollBy(0, top - 300);
      });
      await capture(t.page, `player-test-dm-${kind}`, {});
      await t.context.close();
    }
  }
}
void mePayload;
