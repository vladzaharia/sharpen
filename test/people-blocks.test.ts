import { evictDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import type { Actor } from "../src/settings";
import { applyMergeAction } from "../src/team/merge";
import { noticeReady, nudgeNoticeId, queueNudge } from "../src/team/nudges";
import { setPhone } from "../src/team/phone";
import {
  inServer,
  now,
  people,
  seedGameExtras,
  setupGameExtras,
  write,
} from "./game-extras-fixture";
import { namespace, nextId, workshop } from "./helpers";

setupGameExtras();
const block = (person = "cap") => ({
  action: "block",
  source: "player",
  team: "t1",
  person,
  requestId: crypto.randomUUID(),
});
const undo = (id: string) => ({
  action: "unblock",
  id,
  requestId: crypto.randomUUID(),
});
const list = async (actor: Actor, input?: Record<string, unknown>) => {
  const outcome = await workshop().peopleBlocks(actor, input);
  if ("error" in outcome) throw new Error(outcome.error);
  return outcome.result;
};
const announce = (text: string) => ({
  action: "announcement-add",
  team: "t1",
  gameId: "g1",
  text,
  requestId: crypto.randomUUID(),
});
const board = (actor: Actor, since: number | null = null, audience?: string) =>
  workshop()
    .gamedayGame(actor, "g1", since, audience)
    .then((r) => r.game);

describe("Private contact controls", () => {
  it("limits choices to linked teammates and authorizes each action against live roles", async () => {
    const { player } = people;
    const before = await list(player);
    expect(before.players.map((p) => p.personId).sort()).toEqual([
      "alt",
      "both",
      "cap",
    ]);
    expect(JSON.stringify(before)).not.toContain(people.cap.id);
    const revoked = { ...player, roles: [] };
    for (const person of ["rival", "player", "mgr", "sub", "absent"])
      expect(
        await workshop().peopleBlocks(player, block(person)),
      ).toHaveProperty("error");
    expect(await workshop().peopleBlocks(revoked, block())).toHaveProperty(
      "error",
    );
    expect(
      await workshop().peopleBlocks(player, { ...block(), team: "t2" }),
    ).toHaveProperty("error");
    const saved = await list(player, {
      ...block(),
      owner: people.both.id,
      target: people.alt.id,
    });
    expect(saved.blocked).toMatchObject([{ name: "Kim", personId: "cap" }]);
    expect((await list(people.both)).blocked).toEqual([]);
    expect((await list(people.cap)).blocked).toEqual([]);
    const id = saved.blocked[0]?.id ?? "";
    expect(await workshop().peopleBlocks(people.both, undo(id))).toHaveProperty(
      "error",
    );
    expect(await list(revoked)).toEqual({
      blocked: [{ name: "Former teammate", at: now, id, hidden: "player" }],
      players: [],
    });
    expect((await list(revoked, undo(id))).blocked).toEqual([]);
  });
  it("tells number, position and mark only of people the reader may name", async () => {
    await inServer((sql) => {
      sql.exec("UPDATE people SET number='19' WHERE id='cap'");
      sql.exec(
        "INSERT INTO player_kinds(person_id,team_id,kind,source,updated_by,updated_at) VALUES('cap','','skater','self','x',0),('alt','','goalie','self','x',0),('both','t1','goalie','ca','x',0),('rival','','goalie','self','x',0)",
      );
      sql.exec(
        "INSERT INTO position_ranks(person_id,position,rank,source,updated_by,updated_at) VALUES('cap','D',1,'self','x',0),('cap','C',2,'self','x',0)",
      );
    });
    const { player } = people;
    const known = {
      name: "Kim",
      number: "19",
      position: "D",
      mark: "captain",
    };
    const { players } = await list(player);
    const row = (id: string) => players.find((p) => p.personId === id);
    expect(row("cap")).toMatchObject(known);
    expect(row("alt")).toMatchObject({ position: "G", mark: "alternate" });
    // A team's own answer is not on the player's page, so it is not here.
    expect(row("both")).not.toHaveProperty("position");
    expect(row("rival")).toBeUndefined();
    const { blocked } = await list(player, block());
    expect(blocked).toEqual([
      { ...known, id: blocked[0]?.id, at: now, personId: "cap" },
    ]);
    // Off the team, nothing but the kind of sender is left.
    const gone = await list({ ...player, roles: [] });
    expect(gone.blocked).toEqual([
      {
        id: blocked[0]?.id,
        at: now,
        name: "Former teammate",
        hidden: "player",
      },
    ]);
    expect(gone.players).toEqual([]);
  });
  it("tells a hidden sender by how the reader was reached", async () => {
    const { rival } = people;
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO person_blocks(id,owner,target,source,blocked_at) VALUES('b1',?1,?2,'ask',3),('b2',?1,?3,'announcement',2),('b3',?1,?4,'player',1)",
        rival.id,
        people.cap.id,
        people.alt.id,
        people.player.id,
      );
    });
    expect((await list(rival)).blocked).toEqual([
      { id: "b1", at: 3, name: "Sub request sender", hidden: "ask" },
      { id: "b2", at: 2, name: "Announcement sender", hidden: "announcement" },
      { id: "b3", at: 1, name: "Former teammate", hidden: "player" },
    ]);
  });
  it("keeps positions back where the team does not use them", async () => {
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO position_ranks(person_id,position,rank,source,updated_by,updated_at) VALUES('cap','D',1,'self','x',0)",
      );
      sql.exec(
        "INSERT INTO team_lineup_method(team_id,method,lineup_enabled,match_positions,set_by,set_at) VALUES('t1','smartmatch',1,0,'x',0)",
      );
    });
    const { players } = await list(people.player);
    expect(players.find((p) => p.personId === "cap")).not.toHaveProperty(
      "position",
    );
  });
  it("keeps a single private choice across retries, restart, a second club and a fresh choice", async () => {
    const body = block();
    const save = () => list(people.player, body);
    const [a, b, c] = await Promise.all([
      save(),
      save(),
      list(people.player, block()),
    ]);
    expect(a.blocked).toHaveLength(1);
    expect(a).toEqual(b);
    expect(b).toEqual(c);
    const request = undo(a.blocked[0]?.id ?? "");
    await evictDurableObject(workshop());
    expect(await save()).toEqual(a);
    const server = nextId();
    await seedGameExtras(server);
    expect(
      await namespace().getByName(server).peopleBlocks(people.player),
    ).toMatchObject({ result: { blocked: [] } });
    expect(
      await workshop().peopleBlocks(people.player, { ...body, person: "alt" }),
    ).toHaveProperty("error");
    expect((await list(people.player, request)).blocked).toEqual([]);
    expect((await save()).blocked).toEqual([]);
    const again = await list(people.player, block());
    expect(again.blocked[0]?.id).not.toEqual(request.id);
    expect(await list(people.player, request)).toEqual(again);
    expect(
      await workshop().peopleBlocks(people.player, undo(request.id)),
    ).toHaveProperty("error");
    expect((await list(people.both, body)).blocked).toHaveLength(1);
  });
  it("filters the actual announcement writer on both apps, rejects stale writer proofs and reloads unchanged games", async () => {
    const first = announce("Private directions");
    await write(people.cap, first);
    const from = (version: number) => ({
      action: "block",
      source: "announcement",
      announcementId: first.requestId,
      version,
      requestId: crypto.randomUUID(),
    });
    expect(await workshop().peopleBlocks(people.rival, from(1))).toHaveProperty(
      "error",
    );
    expect(await workshop().peopleBlocks(people.cap, from(1))).toHaveProperty(
      "error",
    );
    const edit = {
      ...announce("Sam's directions"),
      action: "announcement-edit",
      announcementId: first.requestId,
      expectedVersion: 1,
    };
    await write(people.alt, edit);
    expect(
      await workshop().peopleBlocks(people.player, from(1)),
    ).toHaveProperty("error");
    await write(people.cap, announce("Official meeting point"));
    const before = await board(people.cap);
    if (!before || "unchanged" in before) throw new Error("Missing game");
    expect(before.announcements).toMatchObject([
      { by: "Kim" },
      { by: "Sam", canBlock: true },
    ]);
    const { blocked } = await list(people.cap, from(2));
    expect(blocked).toMatchObject([{ personId: "alt" }]);
    const after = await board(people.cap, before.revision);
    if (!after || "unchanged" in after) throw new Error("Stale audience");
    expect(after.announcements).toMatchObject([{ by: "Kim" }]);
    expect(after.audience).toMatch(/^[a-f0-9]{32}$/);
    expect(
      await board(people.cap, before.revision, after.audience),
    ).toMatchObject({ unchanged: true });
    expect(
      await board(people.alt, before.revision, after.audience),
    ).toMatchObject({ announcements: [{ by: "Sam" }] });
    expect(
      await workshop().player(people.cap, "game", { id: "g1" }),
    ).toMatchObject({ hero: { announcements: [{ by: "Kim" }] } });
    expect(await workshop().gamedayToday(people.cap)).toMatchObject({
      view: { games: [{ announcements: [{ by: "Kim" }] }] },
    });
    expect(await workshop().gamedayHome(people.cap, "t1")).toMatchObject({
      view: { today: { announcements: [{ by: "Kim" }] } },
    });
    expect(
      JSON.stringify(
        await write(people.cap, { ...edit, requestId: crypto.randomUUID() }),
      ),
    ).not.toContain("Sam's directions");
    expect(
      await workshop().dismissAnnouncement(people.cap, {
        gameId: "g1",
        team: "t1",
        announcementId: first.requestId,
        expectedVersion: 2,
      }),
    ).toEqual({ result: { dismissed: false } });
    expect(
      await workshop().player(people.player, "game", { id: "g1" }),
    ).toMatchObject({
      hero: { announcements: [{ by: "Kim" }, { by: "Sam" }] },
    });
    await list(people.cap, undo(blocked[0]?.id ?? ""));
    expect(
      await board(people.cap, before.revision, after.audience),
    ).toMatchObject({ announcements: [{ by: "Kim" }, { by: "Sam" }] });
  });
  it("keeps roster and reply status but hides voluntary contact and notes, including replayed conflicts", async () => {
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO person_phones(person_id,phone,set_by,set_at) VALUES ('player','+14155550132','player',0)",
      );
      sql.exec(
        "INSERT INTO availability(game_id,person_id,status,note,source,set_by,set_at,first_set_at) VALUES ('g1','player','maybe','Personal reason','web','player',0,0)",
      );
    });
    const read = () =>
      workshop().playerPhone(people.cap, { team: "t1", person: "player" });
    expect(await read()).toMatchObject({
      phone: "+14155550132",
      discordId: people.player.id,
    });
    const body = {
      opId: crypto.randomUUID(),
      action: "availability-for",
      gameId: "g1",
      personId: "player",
      status: "in",
      expectedVersion: 6,
    };
    const note = () => workshop().submitGameday(people.cap, body);
    expect(JSON.stringify(await note())).toContain("Personal reason");
    await list(people.player, block());
    expect(await read()).toMatchObject({ phone: null, discordId: null });
    expect(JSON.stringify(await note())).not.toContain("Personal reason");
    expect(await board(people.cap)).toMatchObject({
      people: expect.arrayContaining([
        expect.objectContaining({ id: "player", name: "Bo", discordId: null }),
      ]),
      answers: [{ personId: "player", status: "maybe", note: "" }],
    });
    expect(await board(people.alt)).toMatchObject({
      answers: [{ personId: "player", note: "Personal reason" }],
    });
    expect(
      await workshop().playerPhone(people.alt, {
        team: "t1",
        person: "player",
      }),
    ).toMatchObject({ phone: "+14155550132" });
  });
  it("lets a Captain who blocked a player keep the team's number for them, never the other way", async () => {
    const write = (phone: string) =>
      inServer((sql) =>
        setPhone(sql, "cap", "player", phone, now, {
          roles: { captainRoleId: "captain", alternateRoleId: "alternate" },
          manager: true,
        }),
      );
    const { blocked } = await list(people.cap, block("player"));
    await write("+14155550133");
    await list(people.cap, undo(blocked[0]?.id ?? ""));
    await list(people.player, block());
    await expect(write("+14155550134")).rejects.toThrow("Only the player");
  });
  it("rechecks personal nudges at dispatch, including after a move, without losing unrelated nudges", async () => {
    const send = (sender: string, ids: string[]) =>
      inServer((_, storage) =>
        queueNudge({ storage } as Core, "g3", sender, ids, now),
      );
    const ready = (id: string) =>
      inServer((_, storage) =>
        noticeReady(
          { storage } as Core,
          nudgeNoticeId("g3", now + 86400, id),
          now * 1000,
        ),
      );
    expect(await send("cap", ["player", "both"])).toMatchObject({ queued: 2 });
    expect(await ready(people.player.id)).toBe("send");
    await list(people.player, block());
    expect(await ready(people.player.id)).toBe("drop");
    expect(await ready(people.both.id)).toBe("send");
    await inServer((sql) => {
      sql.exec("INSERT INTO people(id,name) VALUES('league','Kim')");
      applyMergeAction(
        {
          sql,
          who: {
            actorId: people.mgr.id,
            access: { manager: true },
            rank: () => null,
          },
          now: now + 1,
        },
        {
          action: "player-merge",
          personId: "league",
          discordId: people.cap.id,
        },
      );
    });
    expect(await ready(people.player.id)).toBe("drop");
    expect(await ready(people.both.id)).toBe("send");
    await inServer((sql) => {
      sql.exec(
        "UPDATE games SET starts_at=starts_at+3600,moved_at=? WHERE id='g3'",
        now + 1,
      );
    });
    expect(await send("league", ["player"])).toMatchObject({ queued: 0 });
    expect(await send("alt", ["player"])).toMatchObject({ queued: 1 });
  });
});
