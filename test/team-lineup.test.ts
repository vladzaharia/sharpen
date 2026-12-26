import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { jerseyEmoji, scoreEmoji, textEmoji } from "../src/emojis";
import { linesPicture } from "../src/pictures/team";
import {
  answer,
  answerCounts,
  requestReconfirm,
} from "../src/team/availability";
import {
  type CardGame,
  GAME_SQL,
  lineupLines,
  lineupState,
  rowName,
} from "../src/team/card";
import {
  type DmGame,
  lineupChangedMessage,
  movedUpMessage,
} from "../src/team/dm-messages";
import {
  deleteGame,
  type GameRow,
  onChanged,
  removeTeamGames,
} from "../src/team/games";
import { teamModule } from "../src/team/module";
import { nightMessage } from "../src/team/night-dm";
import { lineupNoticeId, noticeReady } from "../src/team/nudges";
import {
  lineupRanks,
  savePositions,
  saveTeamKind,
} from "../src/team/positions";
import { importPositions } from "../src/team/positions-import";
import { cardPostId, gameTicket } from "../src/team/posts";
import { ensureRoster, publishedSpot, readRoster } from "../src/team/roster";
import { saveGameSettings } from "../src/team/settings";
import { channelId, guildId, interaction, userId, workshop } from "./helpers";
import { expectLogs } from "./setup";
import { useTeamModule } from "./team-stub";

// The real team module in both modes; broken mode's stub steps aside for this file.
let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const DAY = 86400;
const teamRole = "100000000000000031";
const captainRole = "100000000000000032";
const member = (id: string, name: string, captain = false) => ({
  user: { id, username: name },
  roles: captain ? [teamRole, captainRole] : [teamRole],
  permissions: "0",
});
const captain = member(userId, "Skater", true);
const captain2 = member("100000000000000007", "Kim", true);
const text = (response: unknown) => JSON.stringify(response);
const nowSeconds = () => Math.floor(Date.now() / 1000);
const inServer = <T>(run: (sql: SqlStorage, core: Core) => T) =>
  runInDurableObject(workshop(), async (_, state) =>
    run(state.storage.sql, { storage: state.storage } as Core),
  );

type Ranks = Partial<Record<"C" | "W" | "D" | "G", number>>;
const C: Ranks = { C: 1, W: 2 };
const W: Ranks = { W: 1, C: 2 };
const D: Ranks = { D: 1 };
const G: Ranks = { G: 1 };
let people = 0;
const discordOf = (id: string) =>
  `1000000000000002${String(Number(id.slice(1))).padStart(2, "0")}`;

/** Teams on; Blue Team with two Captains and the template given. Quiet hours are well away from now. */
async function seed(shape = { max_lines: 3, max_pairs: 2, goalies: 1 }) {
  const hour = (n: number) =>
    `${String((new Date().getUTCHours() - 8 + 24 + n) % 24).padStart(2, "0")}:00`;
  await inServer((sql) => {
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      teamRole,
    );
    for (const [id, name, discord] of [
      ["cap", "Skater", userId],
      ["cap2", "Kim", captain2.user.id],
    ] as const) {
      sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", id, name);
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        discord,
        id,
        JSON.stringify([teamRole, captainRole]),
      );
    }
    saveGameSettings(sql, "t1", shape);
  });
  await runInDurableObject(workshop(), (_, state) => {
    state.storage.kv.put("guild-id", guildId);
    const stored = state.storage.kv.get<Record<string, unknown>>("settings");
    state.storage.kv.put("settings", {
      ...stored,
      captainRoleId: captainRole,
      alternateRoleId: "",
      team: { quietStart: hour(3), quietEnd: hour(4) },
    });
  });
}

/** Players with their first-choice positions, each answering In in order. */
const players = (gameId: string, ...ranks: Ranks[]) =>
  inServer((sql) =>
    ranks.map((rank, n) => {
      const id = `p${++people}`;
      sql.exec(
        "INSERT INTO people (id, name, number) VALUES (?, ?, ?)",
        id,
        `Player ${people}`,
        String(people),
      );
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        discordOf(id),
        id,
        JSON.stringify([teamRole]),
      );
      savePositions(
        sql,
        id,
        {
          kind: rank.G === 1 ? "goalie" : "skater",
          C: null,
          W: null,
          D: null,
          ...rank,
        },
        "self",
        id,
      );
      sql.exec(
        `INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at)
         VALUES (?, ?, 'in', 'card', ?, ?, ?)`,
        gameId,
        id,
        id,
        n,
        n,
      );
      return id;
    }),
  );

/** One answer through the real answer path, so the roster hears it in the same transaction. */
const reply = (gameId: string, personId: string, status: "in" | "out") =>
  inServer((sql) =>
    answer(
      sql,
      { personId, rank: () => "player", onTeam: () => true },
      nowSeconds(),
      { gameId, status },
    ),
  );

let games = 0;
const game = (startsAt = nowSeconds() + DAY) =>
  inServer((sql) => {
    const id = `g${++games}`;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES (?, 't1', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
      id,
      startsAt,
      startsAt + 3600,
    );
    sql.exec(
      "INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt, module, subject, active) VALUES (?, 'game-card', ?, 'm1', ?, 0, 0, 'team', ?, 1)",
      cardPostId(id),
      channelId,
      (startsAt + 3600) * 1000,
      id,
    );
    return id;
  });

const click = (
  customId: string,
  who = captain,
  extra: { id?: string; values?: string[] } = {},
) =>
  interaction({
    ...(extra.id ? { id: extra.id } : {}),
    member: who,
    channel_id: channelId,
    type: 3,
    message: { id: "100000000000000050", flags: 64 },
    data: {
      custom_id: customId,
      ...(extra.values ? { values: extra.values } : {}),
    },
  });
/** What the presser reads: the answer itself, or the one that waits for its picture. */
const send = async (request: ReturnType<typeof interaction>) => {
  const answer = text(await workshop().handle(request));
  const later = await inServer(
    (sql) =>
      sql
        .exec<{ response: string }>(
          "SELECT response FROM replies WHERE id = ?",
          request.id,
        )
        .toArray()[0]?.response,
  );
  return later ?? answer;
};
const roster = (gameId: string) => inServer((sql) => readRoster(sql, gameId));
const slotOf = async (gameId: string, personId: string) =>
  (await roster(gameId))?.slots.find((s) => s.personId === personId)?.slot;
const post = (gameId: string) =>
  inServer((sql) =>
    sql
      .exec<{ revision: number; repost: number }>(
        "SELECT revision, repost FROM posts WHERE id = ?",
        cardPostId(gameId),
      )
      .one(),
  );
/** The ticket as it stands now, or `ahead` days before the game. */
const card = (gameId: string, ahead = 0) =>
  inServer((sql, core) => {
    const game = sql
      .exec(
        "SELECT games.*, teams.name AS team_name, teams.logo_emoji_id, teams.logo_emoji_name FROM games JOIN teams ON teams.id = games.team_id WHERE games.id = ?",
        gameId,
      )
      .one() as unknown as CardGame;
    return text(
      gameTicket(
        core,
        game,
        ahead ? game.starts_at - ahead * 86_400 : nowSeconds(),
      ),
    );
  });
const open = async (gameId: string) => {
  await send(click(`tm:game:${gameId}:lineup`));
  return (await roster(gameId))?.revision ?? -1;
};
/** Swap two, sent from its form, at the revision the lines showed. */
const move = async (
  gameId: string,
  from: string,
  to: string,
  revision: number,
  who = captain,
) =>
  send(
    interaction({
      type: 5,
      member: who,
      data: {
        custom_id: `tm:game:${gameId}:swap-submit:${revision}`,
        components: [
          ["one", from.toLowerCase()],
          ["two", to.toLowerCase()],
        ].map(([id, value]) => ({
          type: 18,
          component: { type: 3, custom_id: id, values: [value] },
        })),
      },
    } as never),
  );
const publish = async (gameId: string, action = "publish", id?: string) =>
  send(
    click(
      `tm:game:${gameId}:${action}:${(await roster(gameId))?.revision}`,
      captain,
      id ? { id } : {},
    ),
  );
const full = [C, W, W, C, W, W, D, D, D, D, G];

describe("lineup draft", () => {
  it("uses numbered lines in Discord and returns old lineup controls to answers while lineups are off", async () => {
    await seed();
    const g = await game();
    const change = (patch: object) =>
      workshop().submitGameday(
        {
          id: userId,
          name: "Skater",
          roles: [teamRole, captainRole],
          permissions: "0",
        },
        {
          opId: crypto.randomUUID(),
          action: "lineup-method",
          teamId: "t1",
          gameId: g,
          ...patch,
        },
      );
    expect("error" in (await change({ matchPositions: false }))).toBe(false);
    await players(g, ...full);
    const draft = await send(click(`tm:game:${g}:lineup`));
    expect(draft).toContain("Line 1");
    expect(draft).toContain("Line 2");
    expect(draft).not.toMatch(/D pair|pos_[cwd]|[0-9](?:st|nd|rd) choice/);
    const gameTab = () => send(click(`tm:game:${g}:game`));
    expect(await gameTab()).toContain("is posted");
    const subs = await send(click(`tm:game:${g}:find-sub`));
    expect(subs).toContain("A sub for");
    expect(subs).not.toContain("Any position");
    const before = await roster(g);
    const moved = await move(g, "L1S1", "L2S1", before?.revision ?? 0);
    expect(moved).toContain("Line 2");
    expect(
      await slotOf(
        g,
        before?.slots.find((s) => s.slot === "L1S1")?.personId as string,
      ),
    ).toBe("L2S1");
    await publish(g);
    expect(await card(g)).toContain("Line 2");
    const revision = (await roster(g))?.revision;
    expect("error" in (await change({ lineupEnabled: false }))).toBe(false);
    for (const old of [
      "lineup",
      `publish:${revision}`,
      `rebuild-confirm:${revision}`,
    ]) {
      const body = await send(click(`tm:game:${g}:${old}`));
      expect(body).toContain(`"label":"Who's in"`);
      expect(body).not.toMatch(
        /"label":"Lineup"|Publish lineup|Rebuild lineup|Update lineup/,
      );
    }
    expect(await gameTab()).not.toMatch(/3 lines|D pair|forward line/);
    const replies = await card(g);
    expect(replies).toContain("11 in");
    expect(replies).not.toMatch(
      /Line 1|lineup_published|pos_[cwd]|"label":"Positions"/,
    );
    expect(await roster(g)).toBeNull();
  });
  it("a moved game leaves Time changed on its lineup until it is published", async () => {
    await seed();
    const g = await game();
    await players(g, ...full);
    await send(click(`tm:game:${g}:lineup`));
    await inServer((sql) => {
      const before = sql
        .exec("SELECT * FROM games WHERE id = ?", g)
        .one() as unknown as GameRow;
      sql.exec("UPDATE games SET starts_at = starts_at + 3600 WHERE id = ?", g);
      onChanged(sql, g, before, nowSeconds());
    });
    expect((await roster(g))?.needsReview).toContain("Time changed");
    expect(await send(click(`tm:game:${g}:lineup`))).toContain("Time changed");
    await publish(g, "publish");
    expect((await roster(g))?.needsReview).not.toContain("Time changed");
  });

  it("builds the draft from who is In when the Lineup tab opens", async () => {
    await seed();
    const g = await game();
    const ids = await players(g, ...full);
    const body = await send(click(`tm:game:${g}:lineup`));
    const r = await roster(g);
    expect(r?.state).toBe("draft");
    expect(r?.slots.filter((s) => s.personId)).toHaveLength(ids.length);
    expect(await slotOf(g, ids[10] as string)).toBe("G1");
    expect(body).toContain("Send the lines");
    expect(body).toContain(`tm:game:${g}:swap:${r?.revision}`);
    expect(body).toContain('"label":"Lines","value":"lines","default":true');
    // A draft stays off the card.
    expect(await card(g)).not.toContain("lineup_published");
  });

  it("names the whole line in one row of the game's post, without numbers", async () => {
    await seed();
    const g = await game();
    const ids = await players(g, ...full);
    await open(g);
    await publish(g);
    const published = await card(g, 3);
    const number = String(ids[0]).replace("p", "");
    expect(published).toMatch(
      /\*\*Line 1:\*\* Player \d+, Player \d+, Player \d+/,
    );
    expect(published).toContain(`Player ${number}`);
    expect(published).not.toContain(jerseyEmoji(number));
    expect(published).not.toContain(scoreEmoji(Number(number)));
  });

  it("rebuilds an unlocked draft on an answer or a ranking change, and never undoes a move", async () => {
    await seed();
    const g = await game();
    const [a, , , b] = await players(g, ...full);
    let revision = await open(g);
    // The Captain swaps Line 1 and Line 2 centers: both slots lock.
    const from = (await slotOf(g, a as string)) as string;
    const to = (await slotOf(g, b as string)) as string;
    expect(await move(g, from, to, revision)).toContain("are swapped");
    expect(await slotOf(g, a as string)).toBe(to);
    // A ranking change rebuilds the draft but keeps the locked slots.
    await inServer((sql) =>
      savePositions(
        sql,
        b as string,
        { kind: "skater", C: null, W: 1, D: null },
        "self",
        b as string,
      ),
    );
    expect(await slotOf(g, a as string)).toBe(to);
    expect(await slotOf(g, b as string)).toBe(from);
    // The moved player answers Out: their slot stays open and is listed for review.
    await reply(g, a as string, "out");
    let r = await roster(g);
    expect(r?.slots.find((s) => s.slot === to)?.personId).toBeNull();
    expect(r?.needsReview).toEqual([
      `Player ${Number((a as string).slice(1))} is out · ${to === "L1C" ? "Line 1 center" : "Line 2 center"}`,
    ]);
    // A late In fills an unlocked slot, never the locked open one.
    const [late] = await players(g, C);
    await inServer((sql) =>
      sql.exec("DELETE FROM availability WHERE person_id = ?", late),
    );
    await reply(g, late as string, "in");
    r = await roster(g);
    expect(r?.slots.find((s) => s.slot === to)?.personId).toBeNull();
    // Rebuild from Discord starts again: it says the swaps go, and they do.
    revision = r?.revision ?? -1;
    expect(await send(click(`tm:game:${g}:rebuild:${revision}`))).toContain(
      "Rebuild the lines? Your swap is lost",
    );
    expect(await roster(g)).toEqual(r);
    await send(click(`tm:game:${g}:rebuild-confirm:${revision}`));
    expect(
      (await roster(g))?.slots.filter((s) => s.locked && s.slot !== "G1"),
    ).toEqual([]);
  });

  it("a returning player goes back to the locked slot they left, and the note goes", async () => {
    await seed();
    const g = await game();
    const [a, , , b] = await players(g, ...full);
    const revision = await open(g);
    const from = (await slotOf(g, a as string)) as string;
    const to = (await slotOf(g, b as string)) as string;
    await move(g, from, to, revision);
    await reply(g, a as string, "out");
    expect((await roster(g))?.needsReview).toHaveLength(1);
    await reply(g, a as string, "in");
    const r = await roster(g);
    expect(r?.slots.find((s) => s.slot === to)).toMatchObject({
      personId: a,
      locked: true,
      vacatedBy: null,
    });
    expect(r?.needsReview).toEqual([]);
    expect(r?.slots.filter((s) => s.locked && !s.personId)).toEqual([]);
  });

  it("a player a Captain placed elsewhere does not leave an empty locked slot behind", async () => {
    await seed();
    const g = await game();
    const [a, , , b] = await players(g, ...full);
    let revision = await open(g);
    const from = (await slotOf(g, a as string)) as string;
    const to = (await slotOf(g, b as string)) as string;
    await move(g, from, to, revision);
    await reply(g, a as string, "out");
    revision = (await roster(g))?.revision ?? -1;
    // The Captain puts the other center on Spare while the first is out, then the first returns.
    await move(g, to, "spare", revision).catch(() => undefined);
    await reply(g, a as string, "in");
    const r = await roster(g);
    expect(r?.slots.filter((s) => s.locked && !s.personId)).toEqual([]);
    expect(r?.needsReview.filter((n) => n.includes("is out"))).toEqual([]);
  });

  it("an answer in a draft is nobody's edit", async () => {
    await seed();
    const g = await game();
    await players(g, ...full);
    await open(g);
    const [late] = await players(g, C);
    await inServer((sql) =>
      sql.exec("DELETE FROM availability WHERE person_id = ?", late),
    );
    await reply(g, late as string, "in");
    expect((await roster(g))?.updatedBy).toBeNull();
    expect(
      await move(g, "L1C", "L2C", (await roster(g))?.revision ?? -1, captain2),
    ).toContain("are swapped");
  });

  it("an answer waiting to be asked again does not count as In for the draft, the card or the counts", async () => {
    await seed();
    const g = await game();
    await players(g, ...full);
    await open(g);
    expect(
      (await roster(g))?.slots.filter((s) => s.personId).length,
    ).toBeGreaterThan(0);
    await inServer((sql) => requestReconfirm(sql, g));
    await open(g);
    expect((await roster(g))?.slots.filter((s) => s.personId)).toEqual([]);
    expect(await inServer((sql) => answerCounts(sql, g))).toEqual({
      in: 0,
      maybe: 0,
      out: 0,
    });
    const body = await send(click(`tm:game:${g}:lineup`));
    expect(body).toContain("Nobody is in for");
  });

  it("a failing rebuild never loses the answer or the ranking, logs it and flags the lineup", async () => {
    expectLogs("lineup_rebuild_failed");
    await seed();
    const g = await game();
    await players(g, C, W);
    const revision = await open(g);
    const [late, other] = await players(g, C, W);
    await inServer((sql) => {
      sql.exec(
        "DELETE FROM availability WHERE person_id IN (?, ?)",
        late,
        other,
      );
      sql.exec(
        "CREATE TRIGGER boom BEFORE INSERT ON roster_slots BEGIN SELECT RAISE(ABORT, 'boom'); END",
      );
    });
    await reply(g, late as string, "in");
    await inServer((sql) =>
      savePositions(
        sql,
        other as string,
        { kind: "skater", C: null, W: null, D: 1 },
        "self",
        other as string,
      ),
    );
    const standing = await inServer((sql) => ({
      answer: sql
        .exec("SELECT status FROM availability WHERE person_id = ?", late)
        .toArray(),
      rank: sql
        .exec(
          "SELECT rank FROM position_ranks WHERE person_id = ? AND position = 'D'",
          other,
        )
        .toArray(),
    }));
    expect(standing.answer).toEqual([{ status: "in" }]);
    expect(standing.rank).toEqual([{ rank: 1 }]);
    const r = await roster(g);
    expect(r?.revision).toBe(revision);
    expect(r?.slots.filter((s) => s.personId)).toHaveLength(2);
    expect(r?.needsReview).toContain("Lineup not updated");
  });

  it("refuses a stale edit from a second Captain and says who changed it", async () => {
    await seed();
    const g = await game();
    await players(g, ...full);
    const revision = await open(g);
    await move(g, "L1C", "L2C", revision);
    const body = await move(g, "L1W1", "L2W1", revision, captain2);
    expect(body).toContain("Skater changed the lines");
    const r = await roster(g);
    expect(r?.revision).toBe(revision + 1);
    expect(r?.slots.find((s) => s.slot === "L1W1")?.locked).toBe(false);
  });

  it("is for the team's Captain or Alternate only", async () => {
    await seed();
    const g = await game();
    const [p] = await players(g, ...full);
    const body = await send(
      click(
        `tm:game:${g}:lineup`,
        member(discordOf(p as string), "Player", false),
      ),
    );
    expect(body).not.toContain("Send the lines");
    expect(await roster(g)).toBeNull();
  });

  it.each([
    [1, 2],
    [2, 3],
    [4, 2],
    [4, 3],
  ])("lays out %i lines and %i pairs", async (lines, pairs) => {
    await seed({ max_lines: lines, max_pairs: pairs, goalies: 1 });
    const g = await game();
    await players(
      g,
      ...Array.from({ length: lines }, () => [C, W, W]).flat(),
      ...Array.from({ length: pairs * 2 }, () => D),
      G,
      // More than the template holds: the rest are spares.
      ...[C, W, W, C, W, W],
    );
    const body = await send(click(`tm:game:${g}:lineup`));
    const slots = (await roster(g))?.slots ?? [];
    expect(slots.filter((s) => s.slot.startsWith("L"))).toHaveLength(lines * 3);
    expect(slots.filter((s) => s.slot.startsWith("P"))).toHaveLength(pairs * 2);
    expect(slots.every((s) => s.personId)).toBe(true);
    expect(slots.filter((s) => s.slot.startsWith("S"))).toHaveLength(6);
    expect(body).toContain(`Line ${lines}`);
    expect(body).toContain(`D pair ${pairs}`);
    expect(body).not.toContain(`Line ${lines + 1}`);
  });

  it("reads everybody's names once for the picture of the lines", async () => {
    await seed();
    const g = await game();
    const ids = await players(g, C, W, W, C, W, W, D, D, G);
    const reads = (count: number) =>
      inServer((sql, core) => {
        const row = sql
          .exec<CardGame>("SELECT * FROM games WHERE id = ?", g)
          .one();
        const asked: string[] = [];
        const counting = new Proxy(sql, {
          get: (target, key) =>
            key === "exec"
              ? (query: string, ...values: unknown[]) => {
                  asked.push(query);
                  return target.exec(query, ...values);
                }
              : Reflect.get(target, key),
        });
        const storage = new Proxy(core.storage, {
          get: (target, key) =>
            key === "sql" ? counting : Reflect.get(target, key),
        });
        const places = ["L1C", "L1W1", "L1W2", "L2C", "L2W1", "L2W2"];
        const picture = linesPicture(
          { ...core, storage },
          row,
          places.slice(0, count).map((slot, n) => ({
            slot,
            personId: ids[n] ?? null,
          })),
        );
        expect(picture?.alt).toContain("Player");
        return asked.length;
      });
    expect(await reads(6)).toBe(await reads(1));
  });

  it("leaves slots open when too few are In, and still publishes", async () => {
    await seed();
    const g = await game();
    await players(g, C, W, D);
    const body = await send(click(`tm:game:${g}:lineup`));
    expect(body).toContain("Open");
    expect(body).not.toMatch(
      /"label":"Send the lines"(?:[^{}]|\{[^{}]*\})*"disabled":true/,
    );
    await publish(g);
    expect((await roster(g))?.state).toBe("published");
    const published = await card(g, 3);
    expect(published).toMatch(/\*\*Defense:\*\* Player \d+/);
    // The post names who plays; the open spots stay with the lineup.
    expect(published).not.toContain("Open");
    expect((await roster(g))?.publishedOpen.length).toBeGreaterThan(0);
  });

  it("renders a lineup published before open spots were kept, with none", async () => {
    await seed();
    const g = await game();
    await players(g, C, W, D);
    await open(g);
    await publish(g);
    await inServer((sql) =>
      sql.exec(
        "UPDATE rosters SET published_slots = ? WHERE game_id = ?",
        JSON.stringify(readRoster(sql, g)?.publishedSlots ?? []),
        g,
      ),
    );
    expect((await roster(g))?.publishedOpen).toEqual([]);
    const body = await card(g, 3);
    expect(body).toMatch(/\*\*Defense:\*\* Player \d+/);
    expect(body).not.toMatch(/open spots?/);
  });

  it("keeps every lineup row short and the whole lineup small for 4 lines, 3 pairs and 2 goalies", () => {
    const slots = [
      ...[1, 2, 3, 4].flatMap((n) => [`L${n}W1`, `L${n}C`, `L${n}W2`]),
      ...[1, 2, 3].flatMap((n) => [`P${n}L`, `P${n}R`]),
      "G1",
      "G2",
    ].map((slot, at) => ({
      slot,
      personId: at % 5 === 4 ? null : `p${at}`,
      rankUsed: at % 3 === 0 ? 2 : 1,
    }));
    const mark = () => `88 ${rowName("A".repeat(40))} ${textEmoji("rank_c")}`;
    const visible = (row: string) => row.replace(/<a?:\w+:\d+>/g, "E").length;
    const lines = lineupLines(slots, mark);
    expect(lines.filter((l) => /Line \d$/.test(l))).toHaveLength(4);
    expect(lines.filter((l) => /D pair \d$/.test(l))).toHaveLength(3);
    expect(Math.max(...lines.map(visible))).toBeLessThan(40);
    expect(lines.join("\n").length).toBeLessThan(2500);
    expect(lines.length).toBeLessThan(40);
  });

  it("puts a second goalie in goal when the team plays two, and on Spare when it plays one", async () => {
    await seed({ max_lines: 1, max_pairs: 2, goalies: 2 });
    const g = await game();
    const [g1, g2] = await players(g, G, G);
    await open(g);
    expect(await slotOf(g, g1 as string)).toBe("G1");
    expect(await slotOf(g, g2 as string)).toBe("G2");
    await publish(g);
    // Who starts comes first, and the other goalie is named beside him.
    expect(await card(g, 3)).toMatch(/\*\*Goalie:\*\* Player \d+, Player \d+/);
    await inServer((sql) => saveGameSettings(sql, "t1", { goalies: 1 }));
    const h = await game();
    const [h1, h2] = await players(h, G, G);
    await open(h);
    expect(await slotOf(h, h1 as string)).toBe("G1");
    expect(await slotOf(h, h2 as string)).toBe("S1");
  });

  it("honours a team's own Skater or Goalie over the person's: in goal for that team, still a Skater for another", async () => {
    await seed();
    const g = await game();
    const [skater, other] = await players(g, C, C);
    await inServer((sql) => {
      sql.exec("INSERT INTO teams (id, name) VALUES ('t2', 'Red Team')");
      saveTeamKind(sql, skater as string, "t1", "goalie", "ca", "cap");
    });
    await open(g);
    expect(await slotOf(g, skater as string)).toBe("G1");
    expect(await slotOf(g, other as string)).not.toBe("G1");
    expect(
      await inServer((sql) => [
        lineupRanks(sql, skater as string, "t1").G,
        lineupRanks(sql, skater as string, "t2").G,
        lineupRanks(sql, skater as string, "t2").C,
      ]),
    ).toEqual([1, null, 1]);
  });

  it("shows nobody In with Publish disabled, and refuses a publish", async () => {
    await seed();
    const g = await game();
    const body = await send(click(`tm:game:${g}:lineup`));
    expect(body).toContain("Nobody is in for");
    expect(body).toMatch(
      /"label":"Send the lines"(?:[^{}]|\{[^{}]*\})*"disabled":true/,
    );
    expect(await publish(g)).toContain("Nobody is in for");
    expect((await roster(g))?.state).toBe("draft");
  });
});

describe("a game with a lineup", () => {
  const manager = {
    access: { manager: true },
    actorId: "m",
    rank: () => null,
  };
  /** Every kind of dependent: answers, log, nudge, roster with slots, alert, offer. */
  const withEverything = async (g: string) => {
    await players(g, ...full);
    await open(g);
    await inServer((sql) => {
      sql.exec("UPDATE posts SET message_id = NULL WHERE subject = ?", g);
      sql.exec(
        "INSERT INTO nudges (game_id, person_id, at, by) VALUES (?, 'cap', 1, 'cap')",
        g,
      );
      sql.exec(
        "INSERT INTO ca_alerts (id, team_id, game_id, kind, detail, mention, created_at) VALUES (?, 't1', ?, 'moved', '{}', 0, 1)",
        `moved:${g}:1`,
        g,
      );
      sql.exec(
        "INSERT INTO sharpen_offers (session_id, user_id, team_id, game_id, score, via, shown_at, expires_at) VALUES ('s1', 'u1', 't1', ?, 1, 'dm', 1, 2)",
        g,
      );
    });
  };
  const left = (g: string) =>
    inServer((sql) =>
      ["availability", "nudges", "rosters", "roster_slots", "ca_alerts"].map(
        (t) =>
          sql.exec(`SELECT COUNT(*) AS n FROM ${t} WHERE game_id = ?`, g).one()
            .n,
      ),
    );

  it("is deleted with its lineup, alerts and offers", async () => {
    await seed();
    const g = await game();
    await withEverything(g);
    await inServer((sql) => deleteGame(sql, manager, g));
    expect(await left(g)).toEqual([0, 0, 0, 0, 0]);
    expect(
      await inServer((sql) =>
        sql
          .exec("SELECT outcome FROM sharpen_offers WHERE game_id = ?", g)
          .toArray(),
      ),
    ).toEqual([{ outcome: "withdrawn" }]);
  });

  it("goes with its team", async () => {
    await seed();
    const g = await game();
    await withEverything(g);
    await inServer((sql) => {
      sql.exec("UPDATE games SET status = 'cancelled' WHERE id = ?", g);
      removeTeamGames(sql, "t1");
    });
    expect(await left(g)).toEqual([0, 0, 0, 0, 0]);
  });
});

describe("lineup publish", () => {
  it("publishes once under duplicate delivery and reposts the card in the same write", async () => {
    await seed();
    const g = await game();
    await players(g, ...full);
    await open(g);
    const before = await post(g);
    const first = await publish(g, "publish", "200000000000000001");
    const again = await publish(g, "publish", "200000000000000001");
    expect(again).toBe(first);
    expect((await roster(g))?.publishes).toBe(1);
    expect(await post(g)).toEqual({
      revision: before.revision + 1,
      repost: 1,
    });
    // A second press is a no-op too.
    expect(await publish(g)).toContain("Already sent");
    expect((await roster(g))?.publishes).toBe(1);
    expect((await post(g)).revision).toBe(before.revision + 1);
  });

  it("sends once when two press Send the lines at the same time", async () => {
    await seed();
    const g = await game();
    await players(g, ...full);
    const revision = await open(g);
    const before = await post(g);
    const replies = await Promise.all(
      [captain, captain2].map((who) =>
        send(click(`tm:game:${g}:publish:${revision}`, who)),
      ),
    );
    expect(replies.filter((r) => r.includes("Already sent"))).toHaveLength(1);
    expect((await roster(g))?.publishes).toBe(1);
    expect(await post(g)).toEqual({
      revision: before.revision + 1,
      repost: 1,
    });
  });

  it("fits 40 players in the lines and the swap form", async () => {
    await seed({ max_lines: 4, max_pairs: 3, goalies: 1 });
    const g = await game();
    await players(
      g,
      ...Array.from({ length: 6 }, () => [C, W, W]).flat(),
      ...Array.from({ length: 20 }, () => D),
      G,
      G,
    );
    const revision = await open(g);
    const view = (await send(
      click(`tm:game:${g}:lineup`),
    )) as unknown as string;
    const texts = [...view.matchAll(/"content":"((?:[^"\\]|\\.)*)"/g)];
    expect(
      texts.reduce((sum, [, words]) => sum + (words as string).length, 0),
    ).toBeLessThanOrEqual(4000);
    const swap = JSON.parse(
      await send(click(`tm:game:${g}:swap:${revision}`)),
    ) as {
      type: number;
      data: { components: { component: { options: unknown[] } }[] };
    };
    expect(swap.type).toBe(9);
    for (const { component } of swap.data.components)
      expect(component.options.length).toBeLessThanOrEqual(25);
  });

  it("finishes the card update after a restart between publish and delivery", async () => {
    await seed();
    const g = await game();
    const ids = await players(g, ...full);
    await open(g);
    await publish(g);
    await evictDurableObject(workshop());
    const p = await post(g);
    expect(p.repost).toBe(1);
    const shown = await card(g, 3);
    expect(shown).toContain("Line 1");
    expect(shown).toContain("Goalie");
    expect(
      await inServer((sql) => publishedSpot(sql, g, ids[0] as string)),
    ).toBeTruthy();
  });

  it("edits the card in place without a repost during quiet hours", async () => {
    await seed();
    await runInDurableObject(workshop(), (_, state) => {
      const stored = state.storage.kv.get<{ team: object }>("settings");
      state.storage.kv.put("settings", {
        ...stored,
        team: { quietStart: "00:00", quietEnd: "23:59" },
      });
    });
    const g = await game();
    await players(g, ...full);
    await open(g);
    const before = await post(g);
    await publish(g);
    expect(await post(g)).toEqual({ revision: before.revision + 1, repost: 0 });
  });

  it("stages answers after publish, then a swap sends the changes, rings nobody and tells the players moved", async () => {
    await seed();
    const g = await game();
    const ids = await players(g, ...full);
    await open(g);
    await publish(g);
    const out = ids[0] as string;
    const was = (await slotOf(g, out)) as string;
    await reply(g, out, "out");
    const [late] = await players(g, C);
    await inServer((sql) =>
      sql.exec("DELETE FROM availability WHERE person_id = ?", late),
    );
    await reply(g, late as string, "in");
    const r = await roster(g);
    expect(r?.slots.find((s) => s.slot === was)?.personId).toBeNull();
    expect(await slotOf(g, late as string)).toBe("UN1");
    // The card keeps what was published until the changes are sent.
    expect(await card(g, 3)).not.toContain(`Player ${String(late).slice(1)}`);
    expect(await inServer((sql) => publishedSpot(sql, g, out))).toMatchObject({
      slot: was,
    });
    const tab = await send(click(`tm:game:${g}:lineup`));
    expect(tab).toContain("2 changes are not sent");
    expect(tab).toContain("Send the changes");
    await inServer((sql) =>
      sql.exec("UPDATE posts SET repost = 0 WHERE id = ?", cardPostId(g)),
    );
    const before = await post(g);
    await move(g, "UN1", was, r?.revision ?? -1);
    expect((await roster(g))?.publishes).toBe(2);
    expect(await card(g, 3)).toContain(`Player ${String(late).slice(1)}`);
    expect(await post(g)).toEqual({
      revision: before.revision + 1,
      repost: before.repost,
    });
    expect(await inServer((sql) => publishedSpot(sql, g, out))).toBeNull();
    const notices = await inServer((sql) =>
      sql
        .exec<{ id: string }>("SELECT id FROM notices ORDER BY id")
        .toArray()
        .map((row) => row.id),
    );
    const startsAt = await inServer(
      (sql) =>
        sql
          .exec<{ starts_at: number }>(
            "SELECT starts_at FROM games WHERE id = ?",
            g,
          )
          .one().starts_at,
    );
    expect(notices).toEqual(
      [
        lineupNoticeId(g, startsAt, discordOf(out)),
        lineupNoticeId(g, startsAt, discordOf(late as string)),
      ].sort(),
    );
    // Update with nothing staged changes nothing.
    await publish(g);
    expect((await roster(g))?.publishes).toBe(2);
    // A notice for a game that was cancelled before it went is dropped.
    await inServer((sql) =>
      sql.exec("UPDATE games SET status = 'cancelled' WHERE id = ?", g),
    );
    expect(
      await inServer((_, core) =>
        noticeReady(core, lineupNoticeId(g, startsAt, discordOf(out))),
      ),
    ).toBe("drop");
  });

  it("shows the player's spot in the game-day DM once the lineup is out", async () => {
    await seed();
    const g = await game();
    const ids = await players(g, ...full);
    const row = await inServer(
      (sql) =>
        ({
          ...sql
            .exec(
              "SELECT games.*, teams.name AS team_name, teams.logo_emoji_id, teams.logo_emoji_name FROM games JOIN teams ON teams.id = games.team_id WHERE games.id = ?",
              g,
            )
            .one(),
          locker_room: "",
        }) as unknown as DmGame,
    );
    const dm = async (personId: string) =>
      inServer((_sql, core) => text(nightMessage(core, row, personId)));
    expect(await dm(ids[0] as string)).not.toMatch(/Line \d|not out/);
    await open(g);
    await publish(g);
    const spot = await slotOf(g, ids[0] as string);
    expect(await dm(ids[0] as string)).toContain(`Line ${spot?.[1]}`);
    expect(await dm(ids[10] as string)).toContain("You are in goal");
    const [late] = await players(g, C);
    const absent = await inServer((sql) =>
      publishedSpot(sql, g, late as string),
    );
    expect(absent).toBeNull();
    expect(await dm(late as string)).not.toMatch(/Line \d|in goal/);
    for (const words of [text(movedUpMessage(row, guildId, absent))]) {
      expect(words).toContain("No published spot");
      expect(words).not.toContain(textEmoji("roster_scratch"));
      expect(words).not.toContain("You're out of the lineup");
    }
    // A lineup change naming an actual removal keeps its own wording.
    expect(
      text(lineupChangedMessage(row, guildId, undefined, null, true)),
    ).toContain("You're out of the lineup");
  });
});

describe("positions import and lineups", () => {
  const importAs = (names: string[], c: string, w: string) =>
    inServer((sql) => {
      sql.exec("UPDATE position_ranks SET source = 'import'");
      sql.exec("UPDATE player_kinds SET source = 'import'");
      return importPositions(
        sql,
        `Name,Center,Wing,Defense,Goalie\n${names.map((n) => `${n},${c},${w},No,No`).join("\n")}`,
        "mgr",
        false,
      );
    });

  it("an import rebuilds an open draft", async () => {
    await seed();
    const g = await game();
    const ids = await players(g, ...full);
    await open(g);
    const before = (await roster(g))?.revision ?? 0;
    const moved = ids[10] as string;
    const name = await inServer(
      (sql) =>
        sql
          .exec<{ name: string }>("SELECT name FROM people WHERE id = ?", moved)
          .one().name,
    );
    const done = await importAs([name], "1", "2");
    expect(done.imported).toBe(1);
    expect((await roster(g))?.revision).toBeGreaterThan(before);
    expect(await slotOf(g, moved)).not.toBe("G1");
  });

  it("a staged publish clears the positions note and keeps other review notes", async () => {
    await seed();
    const g = await game();
    const ids = await players(g, ...full);
    await open(g);
    await publish(g);
    await reply(g, ids[0] as string, "out");
    await inServer((sql) =>
      sql.exec(
        "UPDATE rosters SET needs_review = ? WHERE game_id = ?",
        JSON.stringify(["Pat Lee: positions changed", "Someone: Out"]),
        g,
      ),
    );
    const staged = (await roster(g))?.revision;
    await publish(g);
    const after = await roster(g);
    expect(after?.publishedRevision).toBe(staged);
    expect(after?.needsReview).toEqual(["Someone: Out"]);
  });

  it("a published lineup asks to be looked at, and publishing clears it", async () => {
    await seed();
    const g = await game();
    const ids = await players(g, ...full);
    await open(g);
    await publish(g);
    const published = await roster(g);
    expect(published?.state).toBe("published");
    const name = await inServer(
      (sql) =>
        sql
          .exec<{ name: string }>(
            "SELECT name FROM people WHERE id = ?",
            ids[0],
          )
          .one().name,
    );
    await importAs([name], "2", "1");
    const after = await roster(g);
    expect(after?.needsReview).toEqual([`${name}: positions changed`]);
    expect(after?.revision).toBe(published?.revision);
    await inServer((sql) =>
      sql.exec(
        "UPDATE rosters SET needs_review = ? WHERE game_id = ?",
        JSON.stringify([...(after?.needsReview ?? []), "Someone: Out"]),
        g,
      ),
    );
    await publish(g);
    const cleared = await roster(g);
    expect(cleared?.needsReview).toEqual(["Someone: Out"]);
    expect(cleared?.revision).toBe(published?.revision);
    expect(cleared?.slots).toEqual(published?.slots);
  });

  it("raises each open card once per import, and no card of another game", async () => {
    await seed();
    const g = await game();
    const other = await game();
    const ids = await players(g, ...full);
    await open(g);
    const before = (await post(g)).revision;
    const otherBefore = (await post(other)).revision;
    const names = await inServer((sql) =>
      [ids[0], ids[1], ids[2]].map(
        (id) =>
          sql
            .exec<{ name: string }>("SELECT name FROM people WHERE id = ?", id)
            .one().name,
      ),
    );
    await importAs(names, "1", "2");
    expect((await post(g)).revision).toBe(before + 1);
    expect((await post(other)).revision).toBe(otherBefore);
  });
});

it("never calls a spot short while somebody stands in it", async () => {
  await seed();
  const g = await game();
  await players(g, W, W, W, W, W, W, D, D, D, D);
  const said = await inServer((sql, core) => {
    // Somebody in goal who never named it as a position.
    sql.exec("INSERT INTO people (id, name) VALUES ('p-any', 'Any')");
    ensureRoster(sql, g, "cap", nowSeconds());
    sql.exec(
      "UPDATE roster_slots SET person_id = 'p-any' WHERE game_id = ? AND slot = 'G1'",
      g,
    );
    // No spot stands open, so only the lines themselves can say who is missing.
    sql.exec(
      "DELETE FROM roster_slots WHERE game_id = ? AND person_id IS NULL",
      g,
    );
    const card = sql.exec<CardGame>(`${GAME_SQL} WHERE games.id = ?`, g).one();
    const rows = sql
      .exec<{ person_id: string; first_set_at: number }>(
        "SELECT person_id, first_set_at FROM availability WHERE game_id = ?",
        g,
      )
      .toArray();
    return lineupState(core, card, rows as never).text;
  });
  expect(said).not.toContain("Short");
});
