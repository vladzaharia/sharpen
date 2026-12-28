import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { accessAskTitle, BELOW_MINIMUM } from "../src/copy";
import { dayAndTime } from "../src/core/game-clock";
import type { Core, Post } from "../src/core/module";
import { jerseyEmoji, textEmoji } from "../src/emojis";
import { HOLLOW_CATALOG, INITIAL_HOLLOWS } from "../src/hollows";
import type { SessionConfig } from "../src/model";
import type { Message } from "../src/protocol";
import { ICE_OWLS, player } from "../src/review/cast";
import { renderSession } from "../src/sharpening/discord-session";
import { renderPanel } from "../src/sharpening/discord-slot";
import { iceMessage } from "../src/stick-puck/render";
import { ALERT_POSTS, type AlertKind, alertMessage } from "../src/team/alerts";
import { changeAnnouncement } from "../src/team/announcements";
import { calledOffStatus, versus } from "../src/team/card";
import {
  answeredForMessage,
  cancelledMessage,
  type DmGame,
  dutyMessage,
  lineupChangedMessage,
  movedManyMessage,
  movedMessage,
  movedUpMessage,
  phoneClearedMessage,
  phoneSetMessage,
  testDmMessage,
  toAnswerMessage,
} from "../src/team/dm-messages";
import { addEvent } from "../src/team/events";
import { sheetAlertText } from "../src/team/league/sheet";
import { nightMessage } from "../src/team/night-dm";
import { offerMessage } from "../src/team/offer-store";
import { placeLine } from "../src/team/place";
import { savePositions } from "../src/team/positions";
import { gameTicket } from "../src/team/posts";
import { syncScheduleAlerts } from "../src/team/schedule-alerts";
import { seasonAlertMessage } from "../src/team/season";
import { askMessage } from "../src/team/sub-messages";
import { calledOffTicket } from "../src/team/ticket/changed";
import { finalTicket } from "../src/team/ticket/final";
import examples from "../web/docs/discord-examples.json" with { type: "json" };
import { channelId, guildId, interaction, userId, workshop } from "./helpers";
import { guideMessage } from "./helpers/guide-message";
import { sharpeningNotices } from "./helpers/guide-sharpening";
import { teamNotices } from "./helpers/guide-team-notices";
import { outbound } from "./setup";
import { arenaWeek, dropInWeek, goerIds } from "./stick-puck-fixtures";

const starts = Date.parse("2026-12-17T21:30:00-08:00") / 1000;
const hour = 3600;
const day = 24 * hour;
const game: DmGame = {
  id: "northshore",
  team_id: "ice-owls",
  starts_at: starts,
  ends_at: starts + 4500,
  time_zone: "America/Los_Angeles",
  status: "scheduled",
  kind: "game",
  opponent: "Northshore",
  rink: "Iceplex, Rink 2",
  locker_room: "3",
  home: 1,
  jersey: "dark",
  team_name: "Ice Owls",
  logo_emoji_id: null,
  logo_emoji_name: null,
};
const inGame = {
  status: "in",
  timing: "on_time",
  running_late_minutes: null,
} as const;
const card = `https://discord.com/channels/${guildId}/${channelId}/${userId}`;
const wing = { slot: "L1W1", personId: "sam", rankUsed: 1 };
const moving = { ...game, previous_starts_at: starts - day };
const when = (seconds: number) =>
  dayAndTime(seconds, starts, game.time_zone, "context");

// The alert renderer supplies the actions, tone, current game, team and claim
// status. Like the rest of the Guide, the decision and names are examples.
function captainPosts(core: Core, at: number, names: Record<string, string>) {
  const { sql } = core.storage;
  const vs = versus(game);
  const place = placeLine(game);
  const short = (need: number) =>
    `${textEmoji("answer_in")} In 9, need ${need}, <t:${starts}:R>`;
  const detail = {
    "goalie-out": {
      title: `Goalie out, ${vs}`,
      lines: [
        `${textEmoji("goalie_start")} ${jerseyEmoji("33")} Goldberg dropped out, <t:${at}:t>`,
      ],
    },
    "below-min": {
      title: `Below 10 players, ${vs}`,
      lines: [short(10), place],
    },
    "below-start": { title: `${BELOW_MINIMUM}, ${vs}`, lines: [short(10)] },
    "late-out": {
      title: `Late out, ${vs}`,
      slot: "L1W1",
      lines: [
        `${textEmoji("answer_out")} ${jerseyEmoji("7")} Dunlop`,
        `Dropped out, <t:${at}:t>`,
      ],
    },
    "late-in": {
      title: `Late in, ${vs}`,
      slot: "X1",
      lines: [
        `${jerseyEmoji("22")} Mendoza`,
        `${textEmoji("lineup_published")} Lineup out <t:${at - hour}:t>`,
        `${textEmoji("answer_in")} Answered <t:${at}:t>`,
      ],
    },
    moved: {
      title: `${textEmoji("game_moved")} Moved, ${vs}`,
      lines: [`Now ${when(starts)}`, `Was ${when(starts - day)}`, place],
    },
    cancelled: {
      title: `${calledOffStatus({ ...game, status: "cancelled" })}, ${vs}`,
      lines: [`Was ${when(starts)}`],
    },
    "cant-post": {
      title: `Could not post, ${vs}`,
      lines: ["The Who’s in card could not be posted in the team channel"],
    },
    "sheet-differs": sheetAlertText("Mendoza", "no_show", "sheet-played"),
    "access-request": {
      title: accessAskTitle("Jonesy"),
      key: "tay",
      lines: [
        `${textEmoji("team")} On the Ice Owls roster`,
        `${jerseyEmoji("74")} Jonesy`,
        `${textEmoji("pos_w")} Wing`,
      ],
    },
    eligibility: {
      title: "Played while suspended, Mendoza",
      lines: [
        `${textEmoji("susp_active")} Mendoza played, ${vs}, ${when(starts)}`,
      ],
    },
    "roster-size": {
      title: "Roster over the limit",
      lines: [`${textEmoji("league")} 21 skaters, limit 20`],
    },
    forfeits: {
      title: "2nd forfeit this season",
      lines: [
        `${textEmoji("league")} Winter 2026`,
        `${textEmoji("rules")} A 3rd may remove the team from the playoffs`,
      ],
    },
  } satisfies Record<
    Exclude<
      AlertKind,
      "suspension" | "penalty-check" | "appeal-due" | "schedule-change"
    >,
    { title: string; lines: string[]; key?: string; slot?: string }
  >;
  const alert = (
    kind: keyof typeof detail,
    when = at,
    dm = false,
    claimant: string | null = null,
  ) =>
    guideMessage(
      alertMessage(
        core,
        {
          id: `example-${kind}`,
          team_id: game.team_id,
          game_id: ["roster-size", "forfeits", "access-request"].includes(kind)
            ? null
            : game.id,
          kind,
          detail: JSON.stringify(detail[kind]),
          mention: 0,
          claimed_by: claimant,
          claimed_at: claimant ? when : null,
          resolved_at: null,
          created_at: when,
        },
        dm,
        when,
      ),
      when,
      names,
    );
  sql.exec(
    `INSERT INTO league_review (id, game_id, team_id, kind, subject, field, detail, created_at,updated_at)
    VALUES ('rink',?,?, 'edited',?,'rink',?,0,0)`,
    game.id,
    game.team_id,
    game.id,
    JSON.stringify({
      source: "league",
      yours: game.rink,
      league: "Iceplex, Rink 1",
      seenAt: at,
    }),
  );
  // The one who asked for the role has a Discord account, so the card opens it.
  sql.exec("INSERT INTO people (id,name) VALUES ('tay','Jonesy')");
  sql.exec(
    "INSERT INTO profiles (discord_id,person_id) VALUES ('100000000000000074','tay')",
  );
  syncScheduleAlerts(core, at);
  const change = sql
    .exec<Parameters<typeof alertMessage>[1]>(
      "SELECT * FROM ca_alerts WHERE kind='schedule-change'",
    )
    .one();
  return {
    missingGoalie: alert("goalie-out"),
    short: alert("below-min"),
    minimum: alert("below-start"),
    lateOut: alert("late-out"),
    lateIn: alert("late-in"),
    changed: alert("moved", starts - 3 * day),
    called: alert("cancelled"),
    sheet: alert("sheet-differs", starts + 2 * hour),
    access: alert("access-request"),
    eligible: alert("eligibility", starts + 2 * hour),
    roster: alert("roster-size"),
    forfeits: alert("forfeits"),
    channelChange: guideMessage(
      alertMessage(core, change, false, at),
      at,
      names,
    ),
    cantPost: alert("cant-post"),
    fallback: alert("goalie-out", at, true),
    claimed: alert("goalie-out", at + 60, true, "kim"),
  };
}

const team = () =>
  runInDurableObject(workshop(), (_, { storage }) => {
    const core: Core = { storage };
    const { sql } = storage;
    const at = starts - 3 * hour;
    const id = game.id;
    const teamId = game.team_id;
    const captainRoleId = "100000000000000010";
    const alternateRoleId = "100000000000000011";
    const role = "100000000000000012";
    storage.kv.put("guild-id", guildId);
    storage.kv.put("settings", {
      timeZone: game.time_zone,
      captainRoleId,
      alternateRoleId,
    });
    sql.exec(
      "INSERT INTO teams (id,name,channel_id,channel_confirmed_at) VALUES (?,?,?,1)",
      teamId,
      game.team_name,
      channelId,
    );
    sql.exec(
      "INSERT INTO team_roles (team_id,role_id,confirmed_by,confirmed_at) VALUES (?,?,?,1)",
      teamId,
      role,
      userId,
    );
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone,local_date,local_time,opponent,rink,locker_room,home,jersey,source,created_at,updated_at)
     VALUES (?,?,?,?,?,'2026-12-17','21:30',?,?,?,1,'dark','manual',0,0)`,
      id,
      teamId,
      starts,
      game.ends_at,
      game.time_zone,
      game.opponent,
      game.rink,
      game.locker_room,
    );
    const players = [
      ["Hollander", "C", "L1C"],
      ["Dunlop", "W", "L1W1"],
      ["Shoresy", "W", "L1W2"],
      ["Germaine", "C", "L2C"],
      ["Conway", "W", "L2W1"],
      ["Braden", "W", "L2W2"],
      ["Dolo", "D", "P1L"],
      ["Hitch", "D", "P1R"],
      ["Goldberg", "G", "G1"],
      ["Mendoza", "C", "maybe"],
      ["Jonesy", "W", "out"],
    ] as const;
    const names: Record<string, string> = {
      [role]: game.team_name,
      [channelId]: "captains",
    };
    const slots = [];
    for (const [name, pos, slot] of players) {
      const { number } = player(ICE_OWLS, name);
      const person = name.toLowerCase();
      const discord = `1000000000000010${number.padStart(2, "0")}`;
      names[discord] = name;
      const roles = [
        role,
        ...(name === "Hollander"
          ? [captainRoleId]
          : name === "Dolo"
            ? [alternateRoleId]
            : []),
      ];
      sql.exec(
        "INSERT INTO people (id,name,number) VALUES (?,?,?)",
        person,
        name,
        number,
      );
      sql.exec(
        "INSERT INTO profiles (discord_id,person_id,roles) VALUES (?,?,?)",
        discord,
        person,
        JSON.stringify(roles),
      );
      savePositions(
        sql,
        person,
        pos === "G"
          ? { kind: "goalie" }
          : { kind: "skater", C: null, W: null, D: null, [pos]: 1 },
        "self",
        person,
        at * 1000,
        false,
      );
      const status = slot === "out" || slot === "maybe" ? slot : "in";
      sql.exec(
        "INSERT INTO availability (game_id,person_id,status,source,set_by,set_at,first_set_at) VALUES (?,?,?,'card',?,?,?)",
        id,
        person,
        status,
        person,
        at,
        at,
      );
      if (status === "in") slots.push({ slot, personId: person, rankUsed: 1 });
    }
    // The Guide shows the ticket as it stands before game day.
    const early = at - 3 * day;
    const card = guideMessage(gameTicket(core, game, early), early, names);
    const post = (kind: keyof typeof ALERT_POSTS, ref: string) => {
      sql.exec(
        "INSERT INTO posts (id,kind,channel_id,expires_at,publish_at,next_attempt,module,subject) VALUES (?,?,?,?,0,0,'team',?)",
        ref,
        kind,
        channelId,
        starts * 1000,
        ref,
      );
      return guideMessage(
        ALERT_POSTS[kind].render(
          core,
          sql.exec<Post>("SELECT * FROM posts WHERE id = ?", ref).one(),
        ),
        at,
        names,
      );
    };
    const status = post("ca-status", `ca:${id}:status`);
    const thread = post("ca-moved", `camoved:${teamId}:${channelId}`);
    sql.exec(
      "INSERT INTO rosters (game_id,state,published_slots,updated_at) VALUES (?,'published',?,0)",
      id,
      JSON.stringify(slots),
    );
    const captains = captainPosts(core, at, names);
    const lines = guideMessage(gameTicket(core, game, early), early, names);
    const calledOff = guideMessage(
      calledOffTicket(core, { ...game, status: "cancelled" }),
      at,
      names,
    );
    sql.exec(
      "UPDATE games SET status='final', goals_for=3,goals_against=2,decided_in='OT',result='W',result_source='league' WHERE id=?",
      id,
    );
    const result = guideMessage(
      finalTicket(core, { ...game, status: "final" }),
      game.ends_at,
      names,
    );
    sql.exec(
      "INSERT INTO league_seasons (provider,league_ref,season_ref,name,discovered_at,first_game_at) VALUES ('local','L1','S1','Winter 2026',?,?)",
      at - day * 14,
      starts,
    );
    const season = guideMessage(
      seasonAlertMessage(core, "season:local:L1:S1"),
      at,
    );
    sql.exec(
      "UPDATE league_seasons SET started_at = ?,started_by = ? WHERE season_ref='S1'",
      at,
      userId,
    );
    const started = guideMessage(
      seasonAlertMessage(core, "season:local:L1:S1"),
      at,
    );
    return {
      ...captains,
      card,
      lines,
      calledOff,
      status,
      thread,
      result,
      season,
      started,
      gameDay: guideMessage(
        nightMessage(core, game, slots[0]?.personId ?? "", { mine: inGame }),
        starts - hour * 3,
        names,
      ),
    };
  });

// The Captain's private panel and the announcements view, a day before the game.
const captainPanels = () =>
  runInDurableObject(workshop(), async (instance, { storage }) => {
    const { sql } = storage;
    const at = starts - day;
    sql.exec("UPDATE games SET status='scheduled' WHERE id=?", game.id);
    const names: Record<string, string> = {
      "100000000000000012": game.team_name,
    };
    for (const person of sql
      .exec<{ discord_id: string; name: string }>(
        "SELECT discord_id,name FROM profiles JOIN people ON people.id=person_id",
      )
      .toArray())
      names[person.discord_id] = person.name;
    const captain = `1000000000000010${player(ICE_OWLS, "Hollander").number.padStart(2, "0")}`;
    changeAnnouncement(
      sql,
      { teamId: game.team_id, gameId: game.id, personId: "dolo" },
      {
        action: "announcement-add",
        id: "entrance",
        text: "Use the west entrance. The lobby doors are locked.",
      },
      at - hour,
    );
    addEvent(
      sql,
      { personId: "dolo", mayManage: true },
      game.team_id,
      {
        id: "drinks",
        gameId: game.id,
        title: "Post-game drinks",
        startsAt: game.ends_at + hour / 4,
        endsAt: game.ends_at + (hour * 5) / 4,
        place: "Kirkland Taproom",
      },
      at - hour,
    );
    // One who has not answered, so that the roll has a reminder to send.
    sql.exec("DELETE FROM availability WHERE person_id='mendoza'");
    vi.setSystemTime(at * 1000);
    const press = async (customId: string) => {
      const response = await instance.handle(
        interaction({
          member: {
            user: { id: captain, username: "Hollander" },
            roles: ["100000000000000012", "100000000000000010"],
            permissions: "0",
          },
          type: 3,
          message: { id: "100000000000000050", flags: 64 },
          data: { custom_id: customId },
        }),
      );
      const { data } = response as { data: Message };
      return guideMessage(data, at, names);
    };
    const panels = {
      managePanel: await press(`tm:game:${game.id}:manage`),
      announcements: await press(`tm:game:${game.id}:gameday:${guildId}`),
    };
    vi.useRealTimers();
    // Nothing here is to be delivered.
    sql.exec("DELETE FROM posts");
    await storage.deleteAlarm();
    return panels;
  });

function reminders() {
  const at = starts - hour * 3;
  return {
    testDm: guideMessage(testDmMessage(guildId), at),
    sub: guideMessage(
      askMessage(guildId, "wing", {
        team: game.team_name,
        goalie: false,
        when: "Fri 9:00 PM",
        captain: "Hollander",
        asked: 1,
        until: null,
      }),
      at,
    ),
    goalie: guideMessage(
      askMessage(guildId, "goal", {
        team: game.team_name,
        goalie: true,
        when: "Fri 9:00 PM",
        captain: "Hollander",
        asked: 1,
        until: null,
      }),
      at,
    ),
    nudge: guideMessage(
      toAnswerMessage(guildId, [{ game, in: 9 }], []),
      starts - day,
    ),
    answered: guideMessage(
      answeredForMessage(game, guildId, "in", {
        rank: "captain",
        name: "Hollander",
      }),
      at,
    ),
    promoted: guideMessage(movedUpMessage(game, guildId, wing), at),
    duty: guideMessage(dutyMessage(game, guildId, "pucks"), at),
    lineup: guideMessage(
      lineupChangedMessage(game, guildId, card, wing, true),
      at,
    ),
    cancelled: guideMessage(
      cancelledMessage({ ...game, status: "cancelled" }, guildId),
      at,
    ),
    moved: guideMessage(
      movedMessage(moving, guildId, true, { status: "in", reconfirm: 1 }),
      starts - day * 3,
    ),
    schedule: guideMessage(
      movedManyMessage(guildId, [
        { game, was: starts - day, to: starts },
        {
          game: {
            ...game,
            id: "second",
            opponent: "Wolves",
            starts_at: starts + day * 9,
          },
          was: starts + day * 5,
          to: starts + day * 9,
        },
      ]),
      starts - day * 3,
    ),
    phone: guideMessage(
      phoneSetMessage(guildId, "captain", "415 555 0142", "Owls Hockey"),
      at,
    ),
    phoneCleared: guideMessage(phoneClearedMessage(guildId), at + 60),
  };
}
function sharpening() {
  const stock = HOLLOW_CATALOG.map((h) => ({
    id: h.id,
    enabled: Number(INITIAL_HOLLOWS.includes(h.id)),
    uses: 0,
    ring_uses: 0,
    cycles_used: 0,
    cycle_capacity: 320,
    generation: 1,
    installed_at: 0,
  }));
  const config: SessionConfig = {
    id: "before-game",
    guildId,
    creatorId: userId,
    channelId,
    startsAt: starts - 5400,
    description: "Ice Owls sharpening",
    capacity: 8,
    slotMinutes: 5,
    priorityRoleId: null,
    publicAt: null,
  };
  const at = starts - day;
  const second = "100000000000000015";
  const priority = "100000000000000016";
  const names = {
    [userId]: "Dunlop",
    [second]: "Braden",
    [priority]: "Ice Owls",
  };
  const bookings = [
    { user_id: second, slot: 0, hollow_id: "radius-1_2" },
    { user_id: userId, slot: 1, hollow_id: "radius-1_2" },
  ] as const;
  const place = { zone: "America/Los_Angeles" };
  const held = config.startsAt + 600;
  return {
    priority: guideMessage(
      renderSession(
        { ...config, priorityRoleId: priority, publicAt: at + hour },
        [...bookings],
        at,
        place,
        stock,
      ),
      at,
      names,
    ),
    underway: guideMessage(
      renderSession(
        config,
        [
          {
            ...bookings[0],
            completed_at: held,
            actual_hollow_id: "radius-1_2",
            outcome: "sharpened",
          },
          bookings[1],
        ],
        held,
        place,
        stock,
      ),
      held,
      names,
    ),
    finished: guideMessage(
      renderSession(
        config,
        bookings.map((r) => ({
          ...r,
          completed_at: held,
          outcome: r.slot === 0 ? "sharpened" : "not-sharpened",
        })),
        held + day,
        place,
        stock,
      ),
      held + day,
      names,
    ),
    cancelledSession: guideMessage(
      renderSession(
        { ...config, cancelled: true },
        [...bookings],
        at,
        place,
        stock,
      ),
      at,
      names,
    ),
    panel: guideMessage(renderPanel(stock), at),
    session: guideMessage(
      renderSession(
        config,
        [{ user_id: userId, slot: 1, hollow_id: "radius-1_2" }],
        at,
        place,
        stock,
      ),
      at,
      { [userId]: "Dunlop" },
    ),
    offer: guideMessage(
      offerMessage({ guildId }, config, 7, "radius-1_2", place.zone, null, at),
      at,
    ),
  };
}
function iceTimes() {
  const example = (week: ReturnType<typeof arenaWeek>) => {
    week.sessions = week.sessions.slice(0, 3);
    for (const [index, key] of [...week.going.keys()].entries())
      if (index !== 1) week.going.delete(key);
    const people = new Map(
      goerIds(2).map((id, index) => [
        id,
        { name: index ? "Germaine" : "Hollander", number: "" },
      ]),
    );
    return guideMessage(iceMessage([week], { people }), week.now / 1000);
  };
  return {
    stick: example(arenaWeek("snoking-kirkland", 2)),
    drop: example(dropInWeek("snoking-kirkland", 1)),
  };
}

describe("Discord examples in the Guide", () => {
  it("publishes only the visible content from Sharpen’s message builders", async () => {
    const data = {
      ...(await team()),
      ...(await captainPanels()),
      ...reminders(),
      ...(await teamNotices()),
      ...(await sharpeningNotices()),
      ...sharpening(),
      ...iceTimes(),
    };
    expect(outbound).not.toHaveBeenCalled();
    const update =
      (
        expect.getState().snapshotState as unknown as {
          _updateSnapshot: string;
        }
      )._updateSnapshot === "all";
    if (!update) {
      expect(data).toEqual(examples);
      return;
    }
    await expect(`${JSON.stringify(data, null, 2)}\n`).toMatchFileSnapshot(
      "../web/docs/discord-examples.json",
    );
  });
});
