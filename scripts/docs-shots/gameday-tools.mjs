// Team-wide lineup choices, a discrepancy with the league sheet, and the
// installed Rally app. The latter uses the mobile browser checks' device bridge.
import {
  installPhone,
  phoneAgenda,
  userAgent,
} from "../mobile-browser-fixture.mjs";
import { guildId, origin, pinned } from "./common.mjs";
import {
  arrived,
  button,
  details,
  dialog,
  draft,
  finished,
  scene,
  sheet,
} from "./gameday.mjs";

function numbered(_, game) {
  game.matchPositions = false;
  game.roster = draft();
  const lines = new Map();
  game.roster.slots = game.roster.slots.map((place) => {
    if (place.position === "G" || place.slot.startsWith("SP")) return place;
    const count = 1 + (lines.get(place.line) ?? 0);
    lines.set(place.line, count);
    return {
      ...place,
      slot: `L${place.line}S${count}`,
      position: "X",
      rankUsed: null,
    };
  });
}

function replies(_, game) {
  game.lineupEnabled = false;
  game.roster = null;
  game.fallbackLineup = game.answers.map((a) => a.personId);
  game.fallbackGoalies = ["p12"];
}

function dispute(s, game) {
  finished(s, game);
  const mine = game.penalties.rows;
  game.penalties.held = {
    id: "sheet1",
    mine,
    league: [mine[0], { ...mine[1], infraction: "Hooking" }],
  };
}

async function device({ page, go, server, shot }) {
  const [game] = server.games;
  const plan = {
    id: `game-${game.id}`,
    kind: "game",
    team: game.team.name,
    title: `${game.team.name} vs ${game.opponent}`,
    place: game.rink,
    start: game.startsAt * 1000,
    end: game.endsAt * 1000,
    zone: "America/Los_Angeles",
    confirmed: true,
    captain: true,
    cancelled: false,
    jersey: game.jersey,
    room: game.lockerRoom,
    roll: {
      active: true,
      expected: game.answers.length,
      arrived: server.attendance.size,
      missing: 1,
      goalies: 1,
    },
    published: game.roster.published.at * 1000,
    bench: [
      "Line 1 · Dunlop · Hollander · Shoresy",
      "Line 2 · Moreau · Germaine · Jonesy",
      "Pair 1 · Dolo · Hitch",
      "Pair 2 · Reed · Conway",
      "Goalie · Goldberg",
      "Spare · Braden",
    ],
  };
  const agenda = phoneAgenda("gameday", guildId, pinned, server.teams, [
    { gameId: game.id, teamId: game.teamId, dressMinutes: 10, plan },
  ]);
  await installPhone(page, origin, "iOS", agenda, "team");
  await go();
  await button(page, "Details").click();
  await button(page, "Follow team").waitFor();
  await shot("mobile-lineup");
  await go("/team/settings");
  await page.getByText("Trips and alarms", { exact: true }).click();
  await button(page, "Team schedule").waitFor();
  await shot("mobile-settings", {
    selector: "[role=dialog]",
    pad: 0,
    fit: true,
  });
  await button(page, "Team schedule").click();
  const trip = page.getByRole("dialog");
  await button(trip, "Add to calendar").waitFor();
  await button(trip, "Follow team").waitFor();
  await shot("mobile-trip");
  await page.keyboard.press("Escape");
  await button(page, "Calendar sync").click();
  await button(trip, "Calendar choices").click();
  await button(trip, "Save choices").waitFor();
  await shot("mobile-choices", sheet);
}

export async function gameTools(phone) {
  await scene(phone, ["dressed"], null, async ({ page, go, shot }) => {
    await button(await details(page, go), "Edit game").click();
    const edit = dialog(page, "Edit game");
    await edit.getByLabel("Dressed before start").fill("10");
    await button(edit, "Save").waitFor();
    await shot("dressed", sheet);
  });
  await scene(
    phone,
    ["mobile-lineup", "mobile-settings", "mobile-trip", "mobile-choices"],
    arrived,
    device,
    {
      userAgent: userAgent("Rally", "iOS"),
    },
  );
  await scene(phone, ["numbered"], numbered, async ({ page, go, shot }) => {
    await go("/g1", "lineup");
    await button(page, "Publish lineup").waitFor();
    await shot("numbered");
  });
  await scene(phone, ["replies"], replies, async ({ page, go, shot }) => {
    await go("/g1", "lineup");
    await button(page, "In 12").waitFor();
    await shot("replies");
  });
  await scene(phone, ["penalties"], dispute, async ({ page, go, shot }) => {
    await go("/g1", "after");
    const selector = ".rally-penalties__section";
    await button(page, /Any penalties|^Penalties/)
      .first()
      .click();
    await page.locator(".rally-penalties__compare").waitFor();
    await page.locator(selector).scrollIntoViewIfNeeded();
    await shot("penalties", { selector });
  });
}
