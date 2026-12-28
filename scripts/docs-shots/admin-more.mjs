import {
  button,
  capturePages,
  dialog,
  item,
  openMenu,
  pageTitle,
  panel,
  text,
} from "./admin.mjs";
import {
  disciplineExample,
  gameDetail,
  heldRow,
  leagueBase,
  leagueId,
  savedCalendar,
  season,
  team,
} from "./admin-mock.mjs";
import { guildId, origin, pinned } from "./common.mjs";
import { rulebooks, topics, viewEntries } from "./rules-book.mjs";

const rule = (group, key, topic, title, body, over = {}) => ({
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
  provider: group === "league" ? leagueId : null,
  edited: false,
  url: `https://example.test/${group}.pdf#page=4`,
  replaces: null,
  ...over,
});
/** The rules read of the dashboard page (the server's rules view, plus what a manager may do). */
export const rulesView = {
  guildId,
  sets: [
    {
      id: "set1",
      authority: "league",
      title: rulebooks.league.title,
      state: "published",
      revision_label: "rev 9/15/2026",
    },
  ],
  league: {
    ...rulebooks.league,
    state: "published",
    revision_label: "rev 9/15/2026",
    version: 0,
  },
  usah: rulebooks.usah,
  groups: [rulebooks.league, rulebooks.usah],
  topics,
  entries: viewEntries(rule),
  values: [],
  canEdit: true,
  canBind: true,
  fileChanged: false,
  csrf: "fixture-csrf",
};

const modal = { selector: "[role=dialog]", pad: 0 };
const draft = {
  ...rulesView.league,
  state: "draft",
  revision_label: "Winter 2026",
};
const ruleRow = (p, title) =>
  p
    .locator(".office-rules-page tbody tr")
    .filter({ hasText: new RegExp(`^${title}`) });
const previewDraft = (p) =>
  p.route(`${origin}/api/team/rules**`, (r) =>
    r.fulfill({
      json: {
        ...rulesView,
        league: draft,
        sets: [
          { ...rulesView.sets[0], id: "published" },
          { ...draft, authority: "league" },
        ],
      },
    }),
  );
export const joinPreview = async (p) => {
  await p.route(`${origin}/api/team/players/join-people**`, (r) =>
    r.fulfill({
      json: {
        guildId,
        csrf: "fixture-csrf",
        people: [
          {
            personId: "pl",
            name: "Conway",
            number: "96",
            account: true,
            games: 14,
          },
          {
            personId: "pr",
            name: "C. Conway",
            number: "96",
            account: false,
            games: 3,
          },
        ],
      },
    }),
  );
  await p.route(`${origin}/api/team/players/join?**`, (r) =>
    r.fulfill({
      json: {
        teams: 1,
        answers: 6,
        replaced: 0,
        stats: 3,
        penalties: 1,
        suspensions: 0,
        phone: false,
        leagueLink: true,
        lineupSpots: 0,
        csrf: "fixture-csrf",
        guildId,
      },
    }),
  );
};
const side = (kind) =>
  kind === "phone" ? ".shell-side--sheet" : ".shell-side";
const listRecords = async (p) => {
  await p.getByRole("checkbox", { name: "Select Conway", exact: true }).check();
  await button(p, "Same person").click();
  await p.getByRole("button", { name: /C\. Conway/ }).waitFor();
};
const reviewJoin = async (p) => {
  await listRecords(p);
  await p.getByRole("button", { name: /C\. Conway/ }).click();
  await p
    .getByRole("button", { name: "Join", exact: true, disabled: false })
    .waitFor();
};
/** A pane is as tall as the window: the window is only as tall as what it holds. */
const tall = (height) => (p, kind) =>
  kind === "desktop" && p.setViewportSize({ width: 1440, height });
const joinSetup = (height) => async (p, kind) => {
  await tall(height)(p, kind);
  await joinPreview(p);
};
const sidePhoto = (_, kind) => ({ selector: side(kind), pad: 0 });
const schedule = async (p) => {
  const field = (name) => p.getByRole("textbox", { name, exact: true });
  await field("Name players see").fill("Winter skills");
  await field("Date").fill("2026-12-22");
  await field("Time").fill("18:00");
  await field("Time").blur();
};
const settings = [
  ["roles", "roles", "Roles"],
  ["channels", "channels", "Channels"],
  ["time", "time", "Time zone and quiet hours"],
  ["teams", "teams?part=league", "League and rinks"],
  ["ice-times", "ice-times?part=posts", "Weekly posts"],
  ["rinks", "ice-times?part=rinks", "Area and rinks", "phone"],
  ["sharpening", "sharpening?part=booking", "Bookings"],
  ["posts", "sharpening?part=posts", "Session posts", "phone"],
  ["equipment", "sharpening?part=equipment", "Equipment"],
  ["offers", "offers", "Offers"],
  ["defaults", "teams?part=defaults", "Team defaults"],
  ["messages", "teams?part=messages", "Messages"],
  ["rulebooks", "teams?part=rulebooks", "Rulebooks", "phone"],
].map(([section, path, title, only]) => ({
  name: `settings-${section}`,
  path: `/settings/${path}`,
  only,
  setup: (p, kind) =>
    p.setViewportSize(
      kind === "desktop"
        ? { width: 1440, height: 1330 }
        : { width: 414, height: 896 },
    ),
  ready: async (p) => {
    await pageTitle(p, title).waitFor();
    if (section === "teams") await button(p, "League for Ice Owls").waitFor();
    if (section === "messages")
      await p.getByRole("region", { name: "Before a game" }).first().waitFor();
  },
  photo: async (p, kind) => {
    // The phone picture of Bookings ends at the fields, as the desktop one does.
    if (section === "sharpening" && kind === "phone") {
      const form = await p.locator(".office-form").first().boundingBox();
      const last = await p
        .getByText("Every member can create sessions")
        .first()
        .boundingBox();
      const y = form.y - 12;
      return {
        clip: {
          x: form.x - 12,
          y,
          width: form.width + 24,
          height: last.y + last.height + 24 - y,
        },
      };
    }
    if (
      ["time", "teams", "sharpening", "posts", "equipment", "offers"].includes(
        section,
      )
    )
      return { selector: ".office-form", fit: true };
    return kind === "desktop" ? { fit: true } : {};
  },
}));

const summer = {
  id: "76",
  key: `${leagueId}:9941:76`,
  name: "Summer playoffs 2026",
  source: season.source,
  first: Date.UTC(2026, 7, 18, 2) / 1000,
  last: Date.UTC(2026, 7, 30, 1) / 1000,
  status: "archived",
};
const withSummer = (p) =>
  p.route(`${origin}/api/team/league?**`, (route) =>
    route.fulfill({
      json: { ...leagueBase, seasons: [...leagueBase.seasons, summer] },
    }),
  );
async function endedSeason(p, deleted) {
  const { first, last } = summer;
  await withSummer(p);
  return p.route(`${origin}/api/team/season**`, (route) =>
    route.fulfill({
      json: {
        ...season,
        ...summer,
        startedAt: first - 86400,
        firstGameAt: first,
        lastGameAt: last,
        schedule: season.schedule.map((row) => ({
          ...row,
          first,
          last,
          games: 4,
        })),
        removal: {
          token: "guide",
          version: 1,
          deletedAt: deleted ? pinned - 3600 : null,
          first,
          last,
          teams: season.teams.map(({ name }) => name),
          games: 8,
          connected: 2,
          blocking: 0,
          firstBlocker: null,
          missing: 1,
          reviews: deleted ? 0 : 2,
        },
      },
    }),
  );
}

const screens = [
  {
    name: "seasons",
    path: "/league?part=seasons",
    setup: withSummer,
    ready: (p) => text(p, summer.name).waitFor(),
    photo: { fit: true },
  },
  {
    name: "season-delete",
    path: "/league/seasons/76",
    only: "phone",
    setup: (p) => endedSeason(p, false),
    act: async (p) => {
      await openMenu(p, "More", "Delete season");
      await item(p, "Delete season").click();
      await p
        .getByRole("dialog", { name: /^Delete / })
        .getByRole("checkbox")
        .check();
    },
    photo: { selector: ".modal--confirm", pad: 0 },
  },
  {
    name: "season-restore",
    path: "/league/seasons/76",
    only: "desktop",
    setup: (p) => endedSeason(p, true),
    act: async (p) => {
      await button(p, "Restore season").click();
      await dialog(p, `Restore ${summer.name}?`).waitFor();
    },
    photo: { selector: ".modal--confirm", pad: 0 },
  },
  ...settings,
  {
    name: "settings-leagues",
    path: "/settings/teams",
    act: async (p) => {
      await button(p, "League for Ice Owls").click();
      await p
        .getByRole("region", { name: "Ice Owls" })
        .or(p.getByRole("dialog", { name: "Ice Owls" }))
        .first()
        .waitFor();
      await text(p, "Rink schedule").waitFor();
      // A pasted link leaves the form ready to save.
      const link = p
        .getByRole("region", { name: "Ice Owls" })
        .or(p.getByRole("dialog", { name: "Ice Owls" }))
        .getByRole("textbox", { name: "Team link" });
      await link.fill("https://league.example.test/teams/ice-owls");
      await link.blur();
    },
    photo: panel,
  },
  {
    name: "calendar",
    path: "/settings/teams",
    only: "phone",
    setup: (p) =>
      p.route(`${origin}/api/team/league-source**`, (r) =>
        r.fulfill({ json: savedCalendar }),
      ),
    act: async (p) => {
      await button(p, "League for Barn Owls").click();
      await dialog(p, "Barn Owls")
        .locator('input[value="calendar.example.test"]')
        .waitFor();
      // The replacement link is typed, so the form is ready to save.
      const box = dialog(p, "Barn Owls");
      await box.getByRole("button", { name: "Replace" }).click();
      const link = box.getByRole("textbox", { name: "Calendar link" });
      await link.fill("https://calendar.example.test/barn-owls.ics");
      await link.blur();
    },
    photo: modal,
  },
  {
    name: "discipline",
    path: `/suspensions?team=${team.id}`,
    role: "manager",
    setup: async (p) => {
      const record = disciplineExample();
      const [first] = record.suspensions;
      const who = {
        personId: first.personId,
        name: "Dolo",
        teamId: team.id,
        team: "Ice Owls",
        teamIds: [team.id],
      };
      await p.route(`${origin}/api/team/discipline**`, (r) =>
        r.fulfill({ json: record }),
      );
      await p.route(`${origin}/api/team/suspensions**`, (r) =>
        r.fulfill({
          json: {
            suspended: [
              {
                ...who,
                number: "3",
                logoEmojiId: null,
                appealBy: first.appealDeadline,
                appealSentOn: null,
                kind: null,
                openEnded: false,
                remaining: 2,
                served: 1,
                games: 3,
                back: null,
              },
            ],
            likely: [],
            changes: [{ id: "r1", ...who }],
            record: [],
          },
        }),
      );
    },
    act: async (p) => {
      await button(p, "Review").first().click();
      await p.getByRole("button", { name: /^Record an appeal/ }).waitFor();
    },
    photo: panel,
  },
  {
    name: "team-messages",
    path: `/teams/${team.id}?part=messages`,
    setup: (p, kind) =>
      p.setViewportSize(
        kind === "phone"
          ? { width: 414, height: 1040 }
          : { width: 1440, height: 1330 },
      ),
    ready: (p) => p.locator(".office-messages input").first().waitFor(),
    // On a phone the sheet ends below the fold: show its last rows.
    act: (p, kind) =>
      kind === "phone" &&
      button(p, "Use defaults").evaluate((el) =>
        el.scrollIntoView({ block: "end" }),
      ),
    photo: panel,
  },
  {
    name: "game-new",
    path: "/games",
    role: "manager",
    act: async (p, kind) => {
      await button(p, "Add game").click();
      const type = (name) => p.getByRole("radio", { name, exact: true });
      await type("Scrimmage").waitFor({ state: "attached" });
      if (kind === "phone") await type("Practice").check({ force: true });
      else {
        await type("Scrimmage").check({ force: true });
        await p.locator('input[name="opponent"]').fill("Wolves");
      }
      await p
        .getByLabel("Date", { exact: true })
        .fill(kind === "phone" ? "2027-01-03" : "2027-01-02");
      await p.getByLabel("Time", { exact: true }).fill("18:30");
      if (kind === "desktop")
        await p.getByRole("spinbutton", { name: "Length" }).fill("75");
      const rink = p.getByRole("textbox", { name: "Rink", exact: true });
      await rink.fill("Kirkland, Rink 1");
      await rink.blur();
    },
    photo: panel,
  },
  {
    name: "game-result",
    path: "/games/g-started",
    role: "manager",
    act: async (p) => {
      await button(p, "Enter result").click();
      await p.getByLabel("Ice Owls, goals").fill("3");
      await p.getByLabel("Northshore, goals").fill("2");
      await p.getByRole("radio", { name: "Overtime" }).check();
      await p.getByRole("radio", { name: "Overtime" }).blur();
    },
    photo: panel,
  },
  {
    name: "session-new",
    path: "/sessions",
    setup: (p, kind) =>
      kind === "desktop" && p.setViewportSize({ width: 1440, height: 1330 }),
    act: async (p, kind) => {
      await p.getByRole("link", { name: "Schedule", exact: true }).click();
      await schedule(p);
      // The phone sheet opens at its top, with the name players see.
      if (kind === "phone")
        await p
          .getByRole("textbox", { name: "Name players see" })
          .evaluate((el) => {
            el.scrollIntoView({ block: "end" });
            document.activeElement.blur();
          });
      if (kind === "desktop") {
        await p
          .getByRole("radio", { name: "Weekly", exact: true })
          .check({ force: true });
        const ends = p.getByRole("combobox", { name: "Ends" });
        await ends.selectOption("count");
        await ends.blur();
      }
    },
    photo: panel,
  },
  {
    name: "organizer",
    path: "/sessions",
    only: "phone",
    role: "organizer",
    act: async (p) => {
      await schedule(p);
      await button(p, "Schedule").waitFor();
      // From the top, or the bar cuts the team's name.
      await p.evaluate(() => {
        for (const node of document.querySelectorAll("*")) node.scrollTop = 0;
      });
    },
  },
  {
    name: "rules",
    path: "/rules",
    setup: (p) =>
      p.route(`${origin}/api/team/rules**`, (r) =>
        r.fulfill({ json: rulesView }),
      ),
    ready: (p) => p.locator(".office-rules-page tbody tr").first().waitFor(),
    act: async (p) => {
      const search = p.getByRole("searchbox", { name: "Find a rule" });
      await search.fill("elect captain");
      await search.blur();
      await ruleRow(p, "Captains and Alternates").waitFor();
    },
    photo: { selector: ".office-rules-page", fit: true },
  },
  {
    name: "rules-edit",
    path: "/rules",
    only: "desktop",
    setup: previewDraft,
    act: async (p) => {
      await ruleRow(p, "Captains and Alternates").press("Enter");
      await p.locator(".office-rule-editor").getByRole("checkbox").waitFor();
    },
    photo: { selector: ".office-rule-editor" },
  },
  {
    name: "rules-publish",
    path: "/rules",
    only: "phone",
    setup: previewDraft,
    act: async (p) => {
      await button(p, "Publish").click();
      await p.getByRole("dialog", { name: /^Publish / }).waitFor();
    },
    photo: modal,
  },
  {
    name: "game-retry",
    path: "/games/g-held?part=posts",
    only: "phone",
    role: "manager",
    setup: (p) =>
      p.route(`${origin}/api/team/game?*`, (r) => {
        const game = gameDetail("g-held");
        const [whosIn, gameDayPost] = game.posts;
        return r.fulfill({
          json: {
            ...game,
            guildId,
            csrf: "fixture-csrf",
            timeZone: "America/Los_Angeles",
            posts: [
              {
                ...whosIn,
                key: "card",
                at: game.starts_at - 7 * 86400,
                state: "failed",
                error: "The channel is missing.",
                messageId: null,
                retryable: true,
              },
              gameDayPost,
            ],
          },
        });
      }),
    ready: (p) => p.getByRole("button", { name: /^Retry/ }).waitFor(),
    // The sheet opens on its first link; the picture shows no focus ring.
    act: async (p) => {
      await p.waitForFunction(() => document.activeElement !== document.body);
      await p.evaluate(() => document.activeElement.blur());
    },
    photo: { fit: true },
  },
  {
    name: "players-review",
    path: "/players",
    role: "manager",
    only: "phone",
    act: async (p) => {
      await button(p, "Review").click();
      await dialog(p, "Accept 1 match?").waitFor();
    },
    photo: modal,
  },
  {
    name: "players-join",
    path: "/players",
    role: "manager",
    setup: joinPreview,
    act: listRecords,
    // The list is one row: the picture ends under it, not at the window's foot.
    photo: async (p, kind) => {
      if (kind === "phone") return sidePhoto(p, kind);
      const pane = await p.locator(".shell-side").boundingBox();
      const row = await p
        .getByRole("button", { name: /C\. Conway/ })
        .boundingBox();
      return { clip: { ...pane, height: row.y + row.height - pane.y + 16 } };
    },
  },
  {
    name: "players-join-confirm",
    path: "/players",
    role: "manager",
    setup: joinSetup(640),
    act: reviewJoin,
    photo: sidePhoto,
  },
  {
    name: "league-rink",
    path: "/league?part=review&change=r0",
    role: "manager",
    setup: (p) =>
      p.route(`${origin}/api/team/league?**`, (r) =>
        r.fulfill({
          json: {
            ...leagueBase,
            held: [
              ["time", "2026-12-17 21:30", "2026-12-17 21:15"],
              ["locker_room", "3", "1"],
            ].map(([field, league, yours], index) =>
              heldRow(`r${index}`, "edited", {
                field,
                source: "rink",
                opponent: "Northshore",
                startsAt: pinned + 27 * 60,
                seenAt: pinned - 3600,
                league,
                yours,
              }),
            ),
          },
        }),
      ),
    ready: (p) =>
      p.getByRole("button", { name: "Use 9:30 PM" }).first().waitFor(),
    photo: { fit: true },
  },
  {
    name: "players-detail",
    path: "/players",
    setup: tall(780),
    role: "manager",
    act: async (p, kind) => {
      await button(p, "Reed").click();
      await p
        .locator(side(kind))
        .getByRole("radio", { name: "Account" })
        .check({ force: true });
      await text(p, "Open in Discord").waitFor();
    },
    photo: sidePhoto,
  },
];
export const run = (kinds) => capturePages(kinds, screens);
