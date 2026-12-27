import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { creditBalance, reserveCredits } from "../src/credits/ledger";
import type { Env } from "../src/env";
import { InputError } from "../src/errors";
import { icePick } from "../src/stick-puck/going";
import { saveSpSettings } from "../src/stick-puck/settings";
import { sessionKey } from "../src/stick-puck/types";
import {
  emptyUsage,
  likelyRinkFilmMinutes,
} from "../src/team/coaching/budget-pricing";
import { clipStills, evidence } from "../src/team/coaching/evidence";
import type { IceCatalog, IcePreview } from "../src/team/coaching/ice-api";
import { iceCatalog, iceChange } from "../src/team/coaching/ice-service";
import {
  commitReceipt,
  type Dispatch,
  type Update,
} from "../src/team/coaching/jobs";
import { practiceState } from "../src/team/coaching/practice";
import { readChanged } from "../src/team/coaching/record/numbers";
import { gameReplays } from "../src/team/coaching/replays";
import { challenge, coachingPanel } from "../src/team/coaching/service";
import { stillAsks } from "../src/team/coaching/stills";
import type { AnalysisResult } from "../src/team/coaching/video-api";
import { type CoachingActor, honeView } from "../src/team/coaching/view";
import { linkAccount, unlinkAccount } from "../src/team/merge";
import { teamModule } from "../src/team/module";
import { guildId, workshop } from "./helpers";
import { iceNow, icePolicy, iceSchedule } from "./hone-ice-fixture";
import { outbound } from "./setup";
import { seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

const id = "20000000-0000-4000-8000-000000000001";
const other = "20000000-0000-4000-8000-000000000002";
const teamId = "t";
const member = (who: string): CoachingActor => ({
  guildId,
  teamId,
  userId: `account-t-${who}`,
  personId: `t-${who}`,
  now: iceNow,
  admin: false,
  review: false,
  staff: false,
});
const player = member("a");
const guest = member("b");
const staff = { ...member("c"), staff: true };
const red = { number: 0, color: 4 };
const sky = { number: 0, color: 14 };
const blue = { number: 8, color: 9 };

function driver(storage: DurableObjectStorage) {
  const { sql } = storage;
  const policy = { ...(env as Env), ...icePolicy() };
  const core = { storage, env: policy };
  const list = (actor = player) => iceCatalog(core, actor);
  const change = (actor: CoachingActor, action: unknown) =>
    storage.transactionSync(() => iceChange(core, actor, action));
  const preview = (actor = player, i = 0, key = id, payer?: unknown) =>
    change(actor, {
      action: "preview",
      id: key,
      sessionId: list(actor).events[i]?.id,
      ...(payer !== undefined && { payer }),
    }) as IcePreview;
  const run = (actor: CoachingActor, p: IcePreview, payer?: unknown) =>
    change(actor, {
      action: "run",
      ...(payer !== undefined && { payer }),
      id: p.id,
      confirmation: p.confirmation,
      sessionId: p.sessionId,
    }) as IceCatalog;
  const update = (action: Update, key = id, enabled = true) =>
    commitReceipt(
      storage,
      { id: key, guildId, teamId },
      policy,
      iceNow,
      enabled,
      action,
    );
  const begin = (actor = player, i = 0, key = id) => {
    const p = preview(actor, i, key);
    run(actor, p);
    const { dispatch } = update({ action: "begin" }, key);
    if (!dispatch) throw new Error("missing dispatch");
    return dispatch;
  };
  const finish = (d: Dispatch, options: Partial<AnalysisResult> = {}) => {
    const result = { ...receipt(d), ...options };
    return update(
      {
        action: "complete",
        cache: false,
        result,
        replay: { parts: 5, mapped: true },
        ice: [
          [0, 0, 14],
          [3000, 0, 14],
          [15000, 0, 4],
          [31000, 8, 9],
        ],
      },
      d.id,
    );
  };
  const link = (actor: CoachingActor, print = red, action = "match", i = 0) => {
    const event = list(actor).events[i];
    const version =
      (action === "assign" && event?.assign) || event?.version || "";
    return { action, sessionId: event?.id, version, ...print };
  };
  const report = (actor = player) =>
    evidence(sql, actor.teamId, iceNow, actor.personId, actor.staff);
  return {
    core,
    sql,
    list,
    change,
    preview,
    run,
    begin,
    finish,
    update,
    link,
    report,
  };
}
function receipt(d: Dispatch): AnalysisResult {
  const q = d.quote;
  const seconds = d.endsAt - d.startsAt;
  const windows = Math.ceil(seconds / 8);
  const cuts = [
    { ...sky, at: 10 },
    { ...red, at: 25 },
  ];
  return {
    coverage: {
      complete: false,
      mode: "full",
      seconds,
      sampledFrames: seconds * 5,
      intervals: [{ start: 0, end: seconds }],
    },
    screening: {
      windows,
      frames: seconds,
      reviewedFrames: 10,
      reviewedSeconds: 22,
      audited: 0,
      openaiMicros: 94000,
      wideMicros: 56400,
    },
    reviewed: 2,
    verificationMicros: 2400,
    usage: {
      processingMicros: q.processingMicros,
      recordingMicros: q.recordingMicros,
      attemptMicros: q.attemptMicros,
      downloads: q.downloads,
      downloadMinutes: q.downloadMinutes,
      footageMinutes: q.footageMinutes,
      openaiMicros: 139400,
      anthropicMicros: 0,
    },
    clips: cuts.map(({ at, number, color }, i) => ({
      id: `move-${i}`,
      angle: "rink",
      start: at - 6,
      end: at + 5,
      at,
      score: 92,
      reads: [
        {
          side: "home",
          metric: "touch",
          observed: i === 0,
          at,
          number,
          sweater: color,
          confidence: 0.98,
          sideConfidence: 0.99,
          numberConfidence: 0.99,
          seenAt: [at - 0.5, at + 0.5],
        },
      ],
    })),
  };
}
const inside = <T>(fn: (d: ReturnType<typeof driver>) => T) =>
  runInDurableObject(workshop(), (_, state) => fn(driver(state.storage)));
let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
beforeEach(() =>
  inside(({ core, sql }) => {
    seedTeam(sql, "t");
    seedTeam(sql, "u");
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES ('t',1,1),('u',1,1)",
    );
    sql.exec(
      "INSERT INTO profiles(discord_id,person_id) SELECT 'account-'||person_id,person_id FROM team_players WHERE team_id='t'",
    );
    sql.exec(
      "INSERT INTO league_roster(provider,league_ref,season_ref,league_team_ref,player_ref,roster_number,first_seen,last_seen) VALUES('p','l','s','mine-t','ref-t-a','00',1,1)",
    );
    sql.exec(
      "UPDATE teams SET jerseys=? WHERE id='t'",
      JSON.stringify({
        jerseyColors: {
          home: { primary: "#74c3e9", secondary: "#ce0e2d" },
          away: { primary: "#ececee", secondary: "#1258cf" },
        },
        loginJersey: "app",
      }),
    );
    iceSchedule(core);
  }),
);
afterEach(() => expect(outbound).not.toHaveBeenCalled());

it("never borrows team credits for a player or requires a balance to join an existing review", () =>
  inside(({ preview, run, sql }) => {
    const account = { teamId, userId: player.userId };
    reserveCredits(
      sql,
      { ...account, reference: "prior", amount: 30, feature: "dropIn" },
      iceNow,
    );
    expect(() => preview(player)).toThrow(/6 credits.*You have 0 credits/);
    expect(creditBalance(sql, { teamId, userId: null }, iceNow).available).toBe(
      300,
    );
    expect(sql.exec("SELECT job_id FROM hone_budget_jobs").toArray()).toEqual(
      [],
    );
    const sponsored = preview(staff, 0, other);
    run(staff, sponsored);
    expect(preview(player)).toMatchObject({
      payer: "player",
      credits: 0,
      duplicate: true,
    });
    expect(creditBalance(sql, account, iceNow).available).toBe(0);
    expect(creditBalance(sql, { teamId, userId: null }, iceNow).reserved).toBe(
      6,
    );
    expect(sql.exec("SELECT job_id FROM hone_budget_jobs").toArray()).toEqual([
      { job_id: other },
    ]);
  }));

it.each([
  ["everyone", "a Captain's", staff],
  ["only players", "a player's", player],
] as const)(
  "limits %s for the month after three of %s searches ran out of time",
  (_, __, who) =>
    inside(({ core, begin, preview, update }) => {
      iceSchedule(core, (sessions) =>
        sessions.map((s) => ({
          ...s,
          startsAt: s.endsAt - (likelyRinkFilmMinutes + 1) * 60,
        })),
      );
      for (let i = 0; i < 3; i++) {
        const key = crypto.randomUUID();
        begin(who, 0, key);
        update(
          {
            action: "failed",
            uncertain: false,
            usage: emptyUsage(),
            error: "search_timeout",
          },
          key,
        );
      }
      const refused = `Film ran out of time 3 times this month. The limit is ${likelyRinkFilmMinutes} minutes until next month.`;
      expect(() => preview(player)).toThrow(refused);
      if (who.staff) expect(() => preview(staff)).toThrow(refused);
      else expect(preview(staff)).toMatchObject({ payer: "team" });
    }),
);

it("lets a Captain or Alternate pay with the team's or their own credits, once", () =>
  inside(({ preview, run, sql }) => {
    const own = preview(staff, 0, id, "player");
    expect(own).toMatchObject({ payer: "player", credits: 6 });
    run(staff, own, "player");
    run(staff, own, "player");
    const club = preview(staff, 1, other, "team");
    expect(club).toMatchObject({ payer: "team", credits: 15 });
    run(staff, club, "team");
    run(staff, club, "team");
    expect(
      sql
        .exec("SELECT account,amount,state FROM credit_entries ORDER BY amount")
        .toArray(),
    ).toEqual([
      { account: staff.userId, amount: 6, state: "reserved" },
      { account: "", amount: 15, state: "reserved" },
    ]);
  }));

it("quotes a Captain an account that is short and still refuses the run", () =>
  inside(({ preview, run, sql }) => {
    reserveCredits(
      sql,
      {
        teamId,
        userId: null,
        reference: "all",
        amount: 300,
        feature: "dropIn",
      },
      iceNow,
    );
    const club = preview(staff, 0, id, "team");
    expect(club).toMatchObject({ payer: "team", credits: 6 });
    expect(() => run(staff, club, "team")).toThrow(/Your team has 0 credits/);
    const own = preview(staff, 0, other, "player");
    run(staff, own, "player");
    expect(
      sql.exec("SELECT job_id FROM hone_budget_jobs").toArray(),
    ).toHaveLength(1);
  }));

it("says who paid: the team to anyone, a person only to themself", () =>
  inside(({ preview, run, list }) => {
    run(staff, preview(staff, 0, id, "player"), "player");
    run(staff, preview(staff, 1, other, "team"), "team");
    const paid = (actor: CoachingActor) =>
      list(actor).events.map((e) => e.paid);
    expect(paid(staff)).toEqual(["player", "team"]);
    expect(paid(player)).toEqual([undefined, "team"]);
  }));

it("needs a new preview for a changed payer", () =>
  inside(({ preview, run, sql }) => {
    const club = preview(staff, 0, id, "team");
    expect(() => run(staff, club, "player")).toThrow(InputError);
    const own = preview(staff, 0, id, "player");
    expect(() => run(staff, own, "team")).toThrow(InputError);
    // Without a payer a Captain's run is the team's.
    expect(() => run(staff, own)).toThrow(InputError);
    expect(sql.exec("SELECT * FROM credit_entries").toArray()).toEqual([]);
  }));

it("refuses an unknown payer and the team's credits for a player", () =>
  inside(({ preview, run, sql }) => {
    for (const payer of ["club", "", null, 1])
      expect(() => preview(staff, 0, id, payer)).toThrow(InputError);
    expect(() => preview(player, 0, id, "team")).toThrow(InputError);
    const own = preview(player, 0, id, "player");
    expect(own.payer).toBe("player");
    expect(() => run(player, own, "team")).toThrow(InputError);
    expect(sql.exec("SELECT * FROM credit_entries").toArray()).toEqual([]);
    run(player, own, "player");
    expect(sql.exec("SELECT account FROM credit_entries").toArray()).toEqual([
      { account: player.userId },
    ]);
  }));

it("links a completed session privately to each Going player without assigning an unverified jersey", () =>
  inside(({ core, list, begin, finish, report, change, link }) => {
    const alsoGoing = member("c");
    iceSchedule(core, (sessions) => {
      const practice = sessions[0];
      if (!practice) throw new Error("Missing practice");
      for (const who of [guest, alsoGoing]) {
        core.storage.transactionSync(() =>
          icePick(
            core,
            who.userId,
            {
              kind: practice.kind,
              monday: "2026-12-14",
              rinkId: practice.rinkId,
              key: sessionKey(practice),
              going: true,
            },
            (practice.startsAt - 10) * 1000,
          ),
        );
      }
      return sessions;
    });
    expect(list(guest).events[0]?.going).toBe(true);
    const replays = (who: CoachingActor) => {
      const panel = coachingPanel(core.storage, who);
      return "replays" in panel ? panel.replays : undefined;
    };
    const first = begin();
    expect(replays(guest)).toBeUndefined();
    expect(finish(first).state).toBe("complete");
    for (const who of [guest, alsoGoing]) {
      const mine = replays(who);
      expect(mine).toMatchObject([
        { sessionId: list(who).events[0]?.id, going: true },
      ]);
      expect(mine?.[0]).not.toHaveProperty("myNumber");
      expect(report(who).personal).toHaveLength(0);
    }
    expect(replays(staff)?.[0]).not.toHaveProperty("going");
    expect(replays(player)?.[0]).not.toHaveProperty("going");
    change(guest, link(guest, red));
    expect(replays(guest)?.[0]).toMatchObject({
      myNumber: red.number,
      myColor: red.color,
    });
    expect(replays(guest)?.[0]).not.toHaveProperty("going");
    expect(
      replays({ ...alsoGoing, now: iceNow + 15 * 86400 })?.[0],
    ).not.toHaveProperty("going");
    expect(replays({ ...guest, now: iceNow + 15 * 86400 })?.[0]).toMatchObject({
      myNumber: red.number,
    });
  }));

it("keeps a listed sheet without a recording match unavailable even on a direct request", async () => {
  await inside(({ sql, list, preview }) => {
    saveSpSettings(sql, { area: "vancouver" }, "test", iceNow * 1000);
    saveSpSettings(
      sql,
      { follow: { all: false, regions: ["vancouver"], rinks: [] } },
      "test",
      iceNow * 1000,
    );
    const from = "2026-12-14";
    const rinkId = "ubc-thunderbird";
    const snapshot = {
      from,
      version: "2",
      sessions: [
        {
          kind: "stick-puck",
          ref: "ubc",
          rinkId,
          surface: "Father Bauer Arena",
          startsAt: iceNow - 5700,
          endsAt: iceNow - 4500,
        },
      ],
      rinks: [
        {
          id: rinkId,
          kind: "stick-puck",
          fetchedAt: iceNow * 1000,
          stale: false,
        },
      ],
    };
    sql.exec(
      "INSERT INTO sp_weeks VALUES (?,?,?,?,?)",
      "vancouver",
      from,
      JSON.stringify(snapshot),
      snapshot.version,
      iceNow * 1000,
    );
    expect(list().events).toMatchObject([
      { surface: "Father Bauer Arena", requestable: false },
    ]);
    for (const actor of [player, staff]) {
      expect(() => preview(actor)).toThrow(
        "Recording unavailable for this rink.",
      );
    }
    expect(sql.exec("SELECT 1 FROM hone_budget_jobs").toArray()).toEqual([]);
    expect(sql.exec("SELECT 1 FROM credit_entries").toArray()).toEqual([]);
  });
});

it("offers a single shared review to any member with no RSVP or staff approval", async () => {
  const order = await inside(({ list, preview, run, sql }) => {
    expect(list().events.map((e) => [e.kind, e.requestable, e.going])).toEqual([
      ["stick-puck", true, false],
      ["drop-in", true, false],
    ]);
    const a = preview();
    const b = preview(staff, 0, other);
    expect(a).toMatchObject({
      teamId,
      clips: 144,
      credits: 6,
      payer: "player",
      minutes: 20,
      duplicate: false,
    });
    expect(b).toMatchObject({ payer: "team", credits: 6 });
    expect(sql.exec("SELECT * FROM credit_entries").toArray()).toEqual([]);
    expect(sql.exec("SELECT id FROM hone_jobs").toArray()).toEqual([]);
    expect(() => run(staff, a)).toThrow(InputError);
    expect(() => run(guest, a)).toThrow(InputError);
    expect(run(player, a).events[0]?.status).toBe("reserved");
    expect(run(staff, b).events[0]?.status).toBe("reserved");
    expect(
      sql.exec("SELECT id,owner,level,game_id FROM hone_jobs").toArray(),
    ).toEqual([{ id, owner: player.userId, level: "own", game_id: null }]);
    return a;
  });
  await evictDurableObject(workshop());
  await inside(({ run, sql }) => {
    expect(run(player, order).events[0]?.status).toBe("reserved");
    expect(sql.exec("SELECT COUNT(*) n FROM hone_budget_jobs").one().n).toBe(1);
    expect(
      sql.exec("SELECT account,amount,state FROM credit_entries").toArray(),
    ).toEqual([{ account: player.userId, amount: 6, state: "reserved" }]);
  });
});

it("links a replay only to its current unambiguous pick without binding the order to the key", () =>
  inside(({ core, sql, list, preview, run, update, finish }) => {
    const original = list().events[0];
    if (!original?.calendarKey) throw new Error("Missing calendar session");
    const order = preview();
    expect(order).not.toHaveProperty("calendarKey");
    let key = "";
    iceSchedule(core, (entries) =>
      entries.map((entry) => {
        if (entry.kind !== "stick-puck") return entry;
        const alias = { ...entry, surface: "Smartsheet Rink 2" };
        key = sessionKey(alias);
        return alias;
      }),
    );
    sql.exec(
      "UPDATE sp_weeks SET version='alias',snapshot=json_set(snapshot,'$.version','alias')",
    );
    expect(key).not.toBe(original.calendarKey);
    expect(run(player, order).events[0]).toMatchObject({
      id: original.id,
      calendarKey: key,
      status: "reserved",
    });
    const { dispatch } = update({ action: "begin" });
    if (!dispatch) throw new Error("Missing dispatch");
    expect(JSON.stringify(dispatch.request)).not.toContain(key);
    expect(dispatch.request).not.toHaveProperty("calendarKey");
    expect(finish(dispatch).state).toBe("complete");
    const replay = list().events[0];
    expect(replay).toMatchObject({
      id: original.id,
      calendarKey: key,
      replay: `game-${id}`,
    });
    const { request } = sql
      .exec<{ request: string }>("SELECT request FROM hone_jobs WHERE id=?", id)
      .one();
    expect(request).not.toContain(key);
    expect(request).not.toContain("calendarKey");
    iceSchedule(core, (entries) =>
      entries.flatMap((entry) =>
        entry.kind === "stick-puck"
          ? [entry, { ...entry, surface: "Smartsheet Rink 2" }]
          : [entry],
      ),
    );
    sql.exec(
      "UPDATE sp_weeks SET version='both',snapshot=json_set(snapshot,'$.version','both')",
    );
    const { calendarKey: _, ...withoutLink } = replay ?? {};
    expect(list().events[0]).toEqual(withoutLink);
    // A teammate using the alternate sheet name reuses the completed
    // session. No team hold and no second personal charge.
    const repeat = preview(staff, 0, other);
    expect(repeat).toMatchObject({
      sessionId: original.id,
      duplicate: true,
      credits: 0,
    });
    run(staff, repeat);
    expect(
      sql.exec("SELECT account,amount,state FROM credit_entries").toArray(),
    ).toEqual([{ account: player.userId, amount: 6, state: "used" }]);
    expect(sql.exec("SELECT job_id FROM hone_budget_jobs").toArray()).toEqual([
      { job_id: id },
    ]);
    sql.exec("DELETE FROM sp_weeks");
    expect(list().events).toEqual([withoutLink]);
  }));

it.each([false, true])(
  "rechecks the scheduled sheet before dispatch and recording consent (started %s)",
  (started) =>
    inside(({ sql, core, begin, run, preview, update, list }) => {
      const original = list().events[0];
      if (!original) throw new Error("Missing test session");
      if (started) begin();
      else run(player, preview());
      iceSchedule(core, (entries) =>
        entries.map((x) => ({ ...x, surface: "Rink 3" })),
      );
      sql.exec(
        "UPDATE sp_weeks SET version='changed',snapshot=json_set(snapshot,'$.version','changed')",
      );
      expect(
        list().events.some(
          (e) =>
            e.id !== original.id &&
            e.surface === "Rink 3" &&
            e.startsAt === original.startsAt,
        ),
      ).toBe(true);
      if (started) {
        expect(update({ action: "check" })).toEqual({
          state: "running",
          allowed: false,
        });
        expect(
          update({ action: "failed", uncertain: false, usage: emptyUsage() }),
        ).toMatchObject({ state: "failed" });
      } else {
        expect(update({ action: "begin" })).toEqual({ state: "cancelled" });
        expect(
          sql.exec("SELECT state FROM hone_jobs WHERE id=?", id).one().state,
        ).toBe("cancelled");
      }
    }),
);

it.each([0, 1])(
  "attaches only matching sweaters and exposes the same replay to non-attendees, kind %i",
  async (i) => {
    await inside(({ begin, finish, sql, report, list, change, link }) => {
      const d = begin(i ? staff : player, i);
      expect(d.request.personal).toBe(i ? undefined : true);
      expect(JSON.stringify(d)).not.toMatch(
        /"credits"|"payer"|"charge"|"account"/,
      );
      expect(d.request).toMatchObject({
        sessionKind: i ? "drop-in" : "stick-puck",
        assignment: { numbers: [], expectedSide: "home" },
        recording: { view: "pano", surface: "Rink 2" },
        feeds: [],
      });
      expect(d.quote.clips).toBe(i ? 384 : 144);
      expect(finish(d).state).toBe("complete");
      const mine = list().events[i];
      expect(mine).toMatchObject({
        personal: 1,
        observations: 2,
        reviewed: 2,
        reviewedSeconds: 22,
        replay: `game-${id}`,
      });
      expect(mine?.prints).toContainEqual({ ...sky, mine: "auto", at: 0 });
      expect(mine?.patterns).toEqual([
        {
          key: "touch",
          hits: 1,
          seen: 2,
          mine: { hits: 1, seen: 1, start: 4 },
        },
      ]);
      const others = list(guest).events[i];
      expect(others?.patterns).toEqual([{ key: "touch", hits: 1, seen: 2 }]);
      expect(others?.prints).toContainEqual({ ...sky, taken: true, at: 0 });
      expect(JSON.stringify(others)).not.toMatch(
        /account-t-|t-a|Micros|credits/i,
      );
      expect(gameReplays(sql, guest)[0]).toMatchObject({
        id: `game-${id}`,
        game: `ice-${id}`,
        sessionId: mine?.id,
      });
      expect(gameReplays(sql, player)[0]).toMatchObject({
        myNumber: 0,
        myColor: 14,
      });
      expect(gameReplays(sql, guest)[0]).not.toHaveProperty("myColor");
      expect(report().personal).toHaveLength(1);
      expect(report().personal[0]?.games[0]?.clips[0]).toMatchObject({
        at: 10,
        print: sky,
        reel: `game-${id}`,
        replay: { start: 4, end: 15 },
      });
      expect(report().personal[0]?.games[0]?.id).toBe(`ice-${id}`);
      expect(report(guest).personal).toHaveLength(0);
      expect(report(guest).team).toHaveLength(0);
      expect(honeView(sql, staff).replays).toHaveLength(1);
      const request = link(guest, red, "match", i);
      const competitor = link(staff, red, "match", i);
      expect(() => change(staff, request)).toThrow(InputError);
      const saved = change(guest, request) as IceCatalog;
      expect(saved.events[i]?.prints).toContainEqual({
        ...red,
        mine: "manual",
        at: 15,
      });
      expect(saved.events[i]?.patterns?.[0]?.mine).toEqual({
        hits: 0,
        seen: 1,
        start: 19,
      });
      expect(() => change(staff, competitor)).toThrow(InputError);
      expect(report(guest).personal).toHaveLength(1);
      expect(
        sql.exec("SELECT account,amount,state FROM credit_entries").toArray(),
      ).toEqual([
        { account: i ? "" : player.userId, amount: i ? 15 : 6, state: "used" },
      ]);
      expect(
        report(staff)
          .players.map((x) => x.id)
          .sort(),
      ).toEqual(["t-a", "t-b"]);
      expect(list({ ...guest, teamId: "u" }).events[i]).not.toHaveProperty(
        "replay",
      );
    });
    await evictDurableObject(workshop());
    await inside(({ sql, change, link, report, list }) => {
      expect(gameReplays(sql, guest)[0]).toMatchObject({
        myNumber: 0,
        myColor: 4,
      });
      expect(() => change(staff, link(staff, red, "unmatch", i))).toThrow(
        InputError,
      );
      expect(() => change(guest, link(guest, blue, "match", i))).toThrow(
        InputError,
      );
      change(guest, link(guest, red, "unmatch", i));
      expect(report(guest).personal).toHaveLength(0);
      change(player, link(player, sky, "unmatch", i));
      expect(report().personal).toHaveLength(0);
      expect(list().events[i]?.prints).toContainEqual({ ...sky, at: 0 });
      change(guest, link(guest, sky, "match", i));
      expect(list(guest).events[i]?.prints).toContainEqual({
        ...sky,
        mine: "manual",
        at: 0,
      });
      expect(report(guest).personal).toHaveLength(1);
    });
  },
);

it("lets a player who asked to be left out match their own sweater", () =>
  inside(({ begin, finish, sql, change, link, report }) => {
    finish(begin());
    sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES('t-b',1)");
    change(guest, link(guest));
    expect(report(guest).personal).toHaveLength(1);
  }));

const gaveUp = (sql: SqlStorage, job = id, { color } = sky) =>
  sql
    .exec<{ who: SqlStorageValue }>(
      `SELECT value->>'$.released' who FROM hone_jobs,json_each(request,'$.assignment.numbers')
        WHERE hone_jobs.id=? AND value->>'$.color'=?`,
      job,
      color,
    )
    .one().who;
it("keeps who gave up a sweater until they take it again, and nobody once somebody else had it", () =>
  inside(({ begin, finish, sql, change, link, list }) => {
    finish(begin());
    const toggle = (actor: CoachingActor, action: string) =>
      change(actor, link(actor, sky, action));
    toggle(player, "unmatch");
    expect(gaveUp(sql)).toBe("t-a");
    toggle(player, "match");
    expect(gaveUp(sql)).toBeNull();
    toggle(player, "unmatch");
    // Another player of the team sees a free sweater, and not whose it was.
    expect(list(guest).events[0]?.prints).toContainEqual({ ...sky, at: 0 });
    expect(JSON.stringify(list(guest))).not.toContain("t-a");
    toggle(guest, "match");
    expect(gaveUp(sql)).toBe(1);
    toggle(guest, "unmatch");
    toggle(player, "match");
    expect(gaveUp(sql)).toBe(1);
  }));

it("takes who gave up a sweater along with an account, and names nobody after an unlink", () =>
  inside(({ begin, finish, sql, change, link }) => {
    sql.exec("DELETE FROM profiles WHERE person_id='t-d'");
    finish(begin());
    finish(begin(staff, 1, other));
    change(guest, link(guest, red, "match", 1));
    change(guest, link(guest, red, "unmatch", 1));
    const now = iceNow * 1000;
    linkAccount(
      sql,
      guest.userId,
      "t-d",
      { name: "account", number: "account", team: "account" },
      staff.userId,
      now,
    );
    expect(gaveUp(sql, other, red)).toBe("t-d");
    // The undo log of an account holds nothing about sweaters of others.
    expect(
      sql.exec("SELECT moved||dropped log FROM player_merges").one().log,
    ).not.toContain("released");
    const linked = { ...guest, personId: "t-d" };
    change(linked, link(linked, red, "match", 1));
    expect(gaveUp(sql, other, red)).toBeNull();
    unlinkAccount(sql, guest.userId, staff.userId, now + 1);
    expect(gaveUp(sql, other, red)).toBe(1);
  }));

const worn = (sql: SqlStorage, { number, color } = red, job = id) =>
  sql
    .exec<{ person_id: string; disputed: number }>(
      "SELECT person_id,disputed FROM hone_numbers WHERE job=? AND number=? AND color=?",
      job,
      number,
      color,
    )
    .toArray();
const byHand = (sql: SqlStorage, { color } = red, job = id) =>
  sql
    .exec<{ who: string | null; at: number | null }>(
      `SELECT value->>'$.by.id' who,value->>'$.by.at' at FROM hone_jobs,json_each(request,'$.assignment.numbers')
        WHERE hone_jobs.id=? AND value->>'$.color'=?`,
      job,
      color,
    )
    .one();

it("lets a Captain put a sweater to a player, to another one and to nobody, and keeps who did it and when", () =>
  inside(({ begin, finish, sql, list, change, link, report }) => {
    finish(begin());
    const put = (person: string | null, print = red, actor = staff) =>
      change(actor, { ...link(actor, print, "assign"), person });
    const seen = (actor: CoachingActor, print = red) =>
      list(actor).events[0]?.prints?.find((p) => p.color === print.color);
    expect(byHand(sql)).toEqual({ who: null, at: null });
    put("t-b");
    expect(worn(sql)).toEqual([{ person_id: "t-b", disputed: 0 }]);
    expect(byHand(sql)).toEqual({ who: staff.userId, at: iceNow });
    expect(report(guest).personal).toHaveLength(1);
    expect(seen(guest)).toEqual({ ...red, at: 15, mine: "manual" });
    expect(seen(staff)).toEqual({ ...red, at: 15, taken: true, wearer: "t-b" });

    const later = { ...staff, userId: "account-t-d", personId: "t-d" };
    put("t-d", red, { ...later, now: iceNow + 60 });
    expect(worn(sql)).toEqual([{ person_id: "t-d", disputed: 0 }]);
    expect(byHand(sql)).toEqual({ who: "account-t-d", at: iceNow + 60 });
    expect(report(guest).personal).toHaveLength(0);

    put(null);
    expect(worn(sql)).toEqual([]);
    expect(byHand(sql)).toEqual({ who: staff.userId, at: iceNow });
    expect(seen(staff)).toEqual({ ...red, at: 15 });
    // Whoever takes it now was not put there by hand.
    expect(gaveUp(sql, id, red)).toBe(1);
    change(guest, link(guest));
    expect(gaveUp(sql, id, red)).toBe(1);
    expect(seen(staff)).toEqual({
      ...red,
      at: 15,
      taken: true,
      wearer: "t-b",
      unsure: true,
    });

    // The Captain says that it is them after all.
    put("t-b");
    expect(gaveUp(sql, id, red)).toBeNull();
    expect(seen(staff)).toEqual({ ...red, at: 15, taken: true, wearer: "t-b" });

    // One that was matched on its own is by hand from now on.
    expect(seen(player, sky)).toMatchObject({ mine: "auto" });
    put("t-a", sky);
    expect(seen(player, sky)).toMatchObject({ mine: "manual" });
  }));

it("settles a disputed sweater when a Captain says whose it is", () =>
  inside(({ begin, finish, sql, list, change, link }) => {
    finish(begin());
    change(guest, link(guest));
    sql.exec("UPDATE hone_numbers SET disputed=1 WHERE person_id='t-b'");
    expect(list(staff).events[0]?.prints).toContainEqual({
      ...red,
      at: 15,
      taken: true,
      wearer: "t-b",
      unsure: true,
    });
    change(staff, { ...link(staff, red, "assign"), person: "t-b" });
    expect(worn(sql)).toEqual([{ person_id: "t-b", disputed: 0 }]);
  }));

it("lets a Captain whose own sweater is disputed say who wore any of them", () =>
  inside(({ begin, finish, sql, list, change, link }) => {
    finish(begin());
    change(staff, link(staff));
    sql.exec("UPDATE hone_numbers SET disputed=1 WHERE person_id='t-c'");
    const put = (person: string | null, print = blue) =>
      change(staff, { ...link(staff, print, "assign"), person });
    const { version, assign } = list(staff).events[0] ?? {};
    expect(version).toBeUndefined();
    put("t-b");
    expect(worn(sql, blue)).toEqual([{ person_id: "t-b", disputed: 0 }]);
    // Their own match waits still: they take and give up nothing for themself.
    const page = { ...link(staff, blue, "assign"), action: "match" };
    expect(page.version).not.toBe(assign);
    put(null);
    for (const action of ["match", "unmatch"])
      for (const version of [link(staff, blue, "assign").version, undefined])
        expect(() =>
          change(staff, { ...link(staff, blue, action), version }),
        ).toThrow(/changed/);
    expect(worn(sql, blue)).toEqual([]);
    put("t-c", red);
    expect(worn(sql)).toEqual([{ person_id: "t-c", disputed: 0 }]);
    expect(list(staff).events[0]?.version).toBeDefined();
    // A player's disputed one closes the session for them, as before.
    sql.exec("UPDATE hone_numbers SET disputed=1 WHERE person_id='t-a'");
    expect(list(player).events[0]).not.toHaveProperty("version");
    for (const actor of [player, guest])
      expect(list(actor).events[0]).not.toHaveProperty("assign");
  }));

it("takes for a sweater whom it offers, and nobody else", () =>
  inside(({ begin, finish, sql, change, link }) => {
    finish(begin());
    // Their role is newer than the last member sync.
    sql.exec("INSERT INTO people(id,name) VALUES('new','New Captain')");
    sql.exec(
      "INSERT INTO profiles(discord_id,person_id) VALUES('account-new','new')",
    );
    sql.exec(
      "INSERT INTO team_roles(team_id,role_id,confirmed_by,confirmed_at) VALUES('t','skaters','test',0)",
    );
    const actor = {
      ...staff,
      userId: "account-new",
      personId: "new",
      roles: ["skaters", "captains"],
      rankRoles: { captainRoleId: "captains", alternateRoleId: "alternates" },
    };
    const offered = () =>
      practiceState(sql, { ...actor, priorities: [] }).roster.map((p) => p.id);
    const put = (person: string) =>
      change(actor, { ...link(actor, red, "assign"), person });
    expect(offered()).toContain("new");
    for (const person of offered().filter((p) => p !== "t-a")) {
      put(person);
      expect(worn(sql)).toEqual([{ person_id: person, disputed: 0 }]);
    }
    put("new");
    // One has left the server, one is blocked.
    sql.exec(
      "INSERT INTO members(id,name,left_at) VALUES('account-t-b','B',2)",
    );
    sql.exec(
      "INSERT INTO person_blocks(id,owner,target,source,blocked_at) VALUES('b','account-t-d','account-new','player',0)",
    );
    for (const person of ["t-b", "t-d"]) {
      expect(offered()).not.toContain(person);
      expect(() => put(person)).toThrow(/on this team/);
    }
    expect(worn(sql)).toEqual([{ person_id: "new", disputed: 0 }]);
  }));

it("lets a Captain put themself on a sweater and take themself off", () =>
  inside(({ begin, finish, sql, list, change, link }) => {
    finish(begin());
    const put = (person: string | null) =>
      change(staff, { ...link(staff, red, "assign"), person });
    put("t-c");
    expect(list(staff).events[0]?.prints).toContainEqual({
      ...red,
      at: 15,
      mine: "manual",
      wearer: "t-c",
    });
    put(null);
    expect(worn(sql)).toEqual([]);
  }));

it("refuses to put a sweater to anybody for a player, another team, or a stale page", () =>
  inside(({ begin, finish, sql, list, change, link }) => {
    finish(begin());
    const state = () =>
      JSON.stringify([
        sql.exec("SELECT * FROM hone_numbers ORDER BY number,color").toArray(),
        sql.exec("SELECT request,revision FROM hone_jobs").toArray(),
      ]);
    const before = state();
    const ask = link(staff, red, "assign");
    const refused = (actor: CoachingActor, action: unknown, why?: RegExp) => {
      expect(() => change(actor, action)).toThrow(why ?? InputError);
      expect(state()).toBe(before);
    };
    // A player's own page, and a Captain's page in a player's hand.
    refused(guest, { ...link(guest, red, "assign"), person: "t-b" });
    refused(guest, { ...ask, person: "t-b" });
    // Another team's Captain does not have this session at all.
    const away = {
      ...staff,
      teamId: "u",
      userId: "account-u-c",
      personId: "u-c",
    };
    refused(away, { ...ask, person: "t-b" }, /changed/);
    for (const person of ["u-a", "nobody", ""])
      refused(staff, { ...ask, person }, /on this team/);
    for (const person of [undefined, 7, ["t-b"], { id: "t-b" }])
      refused(staff, { ...ask, person });
    refused(staff, { ...ask, person: null }, /changed/);
    refused(staff, { ...ask, person: "t-b", number: 1 }, /changed/);
    refused(staff, { ...ask, person: "t-b", by: "account-t-a" });
    refused(staff, { ...link(staff, red, "match"), person: "t-b" });
    // They already have the other one.
    refused(staff, { ...ask, person: "t-a" }, /other jersey/);
    for (const closed of [{ admin: true }, { review: true }])
      refused({ ...staff, ...closed }, { ...ask, person: "t-b" });
    // The same request a second time finds another page.
    change(staff, { ...ask, person: "t-b" });
    expect(() => change(staff, { ...ask, person: "t-d" })).toThrow(/changed/);
    expect(() => change(staff, { ...ask, person: "t-b" })).toThrow(/changed/);
    expect(worn(sql)).toEqual([{ person_id: "t-b", disputed: 0 }]);
    expect(list(staff).events[0]?.version).not.toBe(ask.version);
  }));

it("tells no player who wears a sweater or who said so", () =>
  inside(({ begin, finish, sql, list, change, link }) => {
    finish(begin());
    change(staff, { ...link(staff, red, "assign"), person: "t-b" });
    for (const actor of [player, member("d")]) {
      expect(list(actor).events[0]?.prints).toContainEqual({
        ...red,
        at: 15,
        taken: true,
      });
      expect(JSON.stringify(list(actor))).not.toMatch(/wearer|unsure|t-b|t-c/);
    }
    // Somebody who was left out is not named to the Captain either.
    sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES('t-b',1)");
    expect(list(staff).events[0]?.prints).toContainEqual({
      ...red,
      at: 15,
      taken: true,
    });
    expect(() =>
      change(staff, { ...link(staff, red, "assign"), person: "t-b" }),
    ).toThrow(/^Choose another player for \d+\.$/);
    change(staff, { ...link(staff, red, "assign"), person: "t-d" });
    expect(worn(sql)).toEqual([{ person_id: "t-d", disputed: 0 }]);
  }));

it("keeps the sweater a Captain gave a player through a link of their records, and frees it on the unlink", () =>
  inside(({ begin, finish, sql, change, link }) => {
    sql.exec("DELETE FROM profiles WHERE person_id='t-d'");
    finish(begin(staff, 1, other));
    change(staff, { ...link(staff, red, "assign", 1), person: "t-b" });
    const now = iceNow * 1000;
    linkAccount(
      sql,
      guest.userId,
      "t-d",
      { name: "account", number: "account", team: "account" },
      staff.userId,
      now,
    );
    expect(worn(sql, red, other)).toEqual([{ person_id: "t-d", disputed: 0 }]);
    unlinkAccount(sql, guest.userId, staff.userId, now + 1);
    expect(worn(sql, red, other)).toEqual([{ person_id: "t-b", disputed: 0 }]);
    expect(byHand(sql, red, other).who).toBe(staff.userId);
  }));

it.each([0, 1])(
  "releases a wrong jersey without blocking a new match or accepting stale corrections, kind %i",
  (i) =>
    inside(({ begin, finish, core, sql, list, change, link, report }) => {
      finish(begin(player, i));
      const game = `ice-${id}`;
      const version = honeView(sql, player).reviewVersions?.[game];
      expect(version).toBeTruthy();
      const dispute = {
        action: "dispute",
        requestId: crypto.randomUUID(),
        game,
        version,
      };
      const old = link(player, sky, "unmatch", i);
      expect(() => challenge(sql, player, id)).toThrow(/unavailable/);
      expect(() => challenge(sql, guest, game)).toThrow(/unavailable/);
      expect(report().personal).toHaveLength(1);
      coachingPanel(core.storage, player, dispute);
      expect(report().personal).toHaveLength(0);
      expect(list(guest).events[i]?.prints).toContainEqual({ ...sky, at: 0 });
      expect(() => change(player, old)).toThrow(/changed/);
      change(player, link(player, red, "match", i));
      expect(report().personal[0]?.games[0]?.clips[0]?.print).toMatchObject(
        red,
      );
      change(player, link(player, red, "unmatch", i));
      change(player, link(player, sky, "match", i));
      expect(honeView(sql, player).reviewVersions?.[game]).not.toBe(version);
      expect(() =>
        coachingPanel(core.storage, player, {
          ...dispute,
          requestId: crypto.randomUUID(),
        }),
      ).toThrow(/changed/);
      coachingPanel(core.storage, player, dispute);
      expect(list().events[i]?.prints).toContainEqual({
        ...sky,
        at: 0,
        mine: "manual",
      });
    }),
);

it.each([
  [6000, false],
  [19999, false],
  [20000, true],
])(
  "does not count one short sighting split across files as two independent looks (%i ms)",
  (gap, automatic) =>
    inside(({ begin, update, list, change, link, report }) => {
      const d = begin();
      const first = 14785;
      expect(
        update({
          action: "complete",
          result: { ...receipt(d), clips: [] },
          cache: false,
          replay: { parts: 180, mapped: true },
          ice: [
            [first, 0, 14],
            [first + Number(gap), 0, 14],
          ],
        }).state,
      ).toBe("complete");
      const wearer = () =>
        list().events[0]?.prints?.find((p) => p.color === 14);
      expect(wearer()).toMatchObject({ ...sky, at: first / 1000 });
      expect(wearer()?.mine).toBe(automatic ? "auto" : undefined);
      if (!automatic) {
        change(player, link(player, sky));
        expect(wearer()?.mine).toBe("manual");
      }
      expect(report().personal).toHaveLength(0);
    }),
);

it("keeps measured jersey jumps across the session without inventing a midpoint or a continuous shift", () =>
  inside(({ begin, update, list, change, link }) => {
    const d = begin();
    update({
      action: "complete",
      result: receipt(d),
      cache: false,
      replay: { parts: 180, mapped: true },
      ice: [
        [0, 0, 14],
        [0, 8, 9],
        [1000, 0, 14],
        [29999, 8, 9],
        [30000, 8, 9],
        [38000, 0, 14],
        [82000, 0, 14],
        [93000, 0, 14],
        [180000, 0, 14],
      ],
    });
    const own = list().events[0]?.prints?.find((p) => p.mine);
    expect(own).toEqual({ ...sky, at: 0, more: [93, 180], mine: "auto" });
    change(guest, link(guest, blue));
    expect(list(guest).events[0]?.prints?.find((p) => p.mine)).toEqual({
      ...blue,
      at: 0,
      more: [30],
      mine: "manual",
    });
  }));

it("does not let an unclaimed jersey in the same sequence hide a matched read", () =>
  inside(({ begin, finish, report, change, link }) => {
    const d = begin();
    const r = receipt(d);
    const [first, second] = r.clips;
    if (!first || !second?.reads[0]) throw new Error("expected cuts");
    first.reads.push({
      ...second.reads[0],
      at: first.at,
      metric: "support",
      seenAt: [first.at, first.at + 0.5],
    });
    expect(finish(d, { clips: [first] }).state).toBe("complete");
    expect(report().personal.map((f) => f.key)).toEqual(["touch"]);
    expect(report(guest).personal).toHaveLength(0);
    change(guest, link(guest));
    expect(report(guest).personal.map((f) => f.key)).toEqual(["support"]);
    change(player, link(player, sky, "unmatch"));
    expect(report(guest).personal.map((f) => f.key)).toEqual(["support"]);
    expect(report().personal).toHaveLength(0);
  }));

it("gives each skater in one clip only the pictures of their own decisions", () =>
  inside(({ sql, begin, finish, report, change, link }) => {
    const d = begin();
    const [first, second] = receipt(d).clips;
    if (!first?.reads[0] || !second?.reads[0]) throw new Error("expected cuts");
    first.reads[0].sequence = { before: 8, after: 12 };
    first.reads.push({
      ...second.reads[0],
      at: 13,
      metric: "support",
      seenAt: [13, 13.5],
      sequence: { before: 11, after: 14 },
    });
    // Both decisions first, then the lead-in and result of each.
    first.stills = [10, 13, 8, 12, 11, 14].map((at, i) => [
      at,
      i < 2 ? "s" : "l",
      10 * i,
      10,
    ]);
    expect(finish(d, { clips: [first] }).state).toBe("complete");
    change(guest, link(guest));
    const { id: clip } = sql
      .exec<{ id: string }>("SELECT id FROM hone_clips")
      .one();
    const all = ["0.s", "1.s", "2.l", "3.l", "4.l", "5.l"];
    const seen = (who: CoachingActor) =>
      all.filter((place) => {
        const asks = stillAsks(`${clip}.${place}`);
        if (!asks) throw new Error("expected a valid request");
        return clipStills(sql, who, iceNow, undefined, asks).length;
      });
    const shown = (who: CoachingActor) =>
      report(who).personal[0]?.games[0]?.clips[0]?.stills;
    expect(shown(player)).toEqual({ at: 0, before: 2, after: 3 });
    expect(seen(player)).toEqual(["0.s", "2.l", "3.l"]);
    expect(shown(guest)).toEqual({ at: 1, before: 4, after: 5 });
    expect(seen(guest)).toEqual(["1.s", "4.l", "5.l"]);
    change(player, link(player, sky, "unmatch"));
    expect(seen(player)).toEqual([]);
    expect(seen(guest)).toEqual(["1.s", "4.l", "5.l"]);
  }));

it("rechecks the team grant, session and signed-in profile at each decision", () =>
  inside(({ change, run, list, preview, begin, finish, link, sql }) => {
    const order = preview();
    for (const wrong of [
      { ...order, sessionId: list().events[1]?.id ?? "" },
      { ...order, id: other },
    ]) {
      expect(() => run(player, wrong)).toThrow(InputError);
    }
    for (const edits of [
      { review: true },
      { admin: true },
      { readOnly: true },
      { teamId: "u" },
      { personId: "t-b" },
      { now: iceNow + 900 },
    ]) {
      expect(() => run({ ...player, ...edits }, order)).toThrow(InputError);
    }
    for (const added of [
      { calendarKey: list().events[0]?.calendarKey },
      { level: "own" },
      { assignment: {} },
      { startsAt: 0 },
      { venue: "Stadium" },
      { team: "u" },
      { personId: "t-b" },
      { personal: false },
      { recording: {} },
    ]) {
      expect(() =>
        change(player, {
          action: "preview",
          sessionId: order.sessionId,
          id,
          ...added,
        }),
      ).toThrow(InputError);
    }
    expect(sql.exec("SELECT count(*) n FROM hone_jobs").one().n).toBe(0);
    finish(begin());
    const claim = link(guest);
    const before = link(player, sky, "unmatch");
    change(guest, claim);
    expect(() => change(player, before)).toThrow(InputError);
    const fresh = link(guest, red, "unmatch");
    sql.exec("DELETE FROM profiles WHERE person_id='t-b'");
    expect(() => change(guest, fresh)).toThrow(InputError);
    sql.exec("UPDATE team_hone SET plus_granted=0");
    expect(() => list()).toThrow(InputError);
    expect(() => list(staff)).toThrow(InputError);
    expect(() => change(guest, fresh)).toThrow(InputError);
  }));

// A changed number can hold them under another one, which nothing that leaves them out covers.
it.each([
  ["a left-out player", true, "queued"],
  ["anybody else", false, "ready"],
])("studies changed films again when %s takes a sweater", (_, out, status) =>
  inside(({ begin, finish, sql, change, link }) => {
    finish(begin());
    sql.exec(
      "INSERT INTO hone_path_films(team_id,film,job,parts) VALUES('t','game-'||?1,?1,'[]')",
      id,
    );
    sql.exec(
      "INSERT INTO hone_number_fixes(team_id,film,path,first,moment,number,by,at) VALUES('t','game-'||?,1,0,0,22,'x',0)",
      id,
    );
    sql.exec(
      "INSERT OR REPLACE INTO hone_studies(team_id,source,status) VALUES('t','game-'||?,'ready')",
      id,
    );
    if (out)
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES('t-b',1)");
    const studied = () =>
      sql
        .exec("SELECT status FROM hone_studies WHERE source='game-'||?", id)
        .one().status;
    // Read once at the revision it has, as when the change was made.
    readChanged(sql, iceNow);
    sql.exec(
      "UPDATE hone_studies SET status='ready' WHERE source='game-'||?",
      id,
    );
    change(guest, link(guest));
    readChanged(sql, iceNow);
    expect(studied()).toBe(status);
  }),
);

it("releases only the session claimed under a temporary roster identity on unlink", () =>
  inside(({ sql, begin, finish, link, change, list, report }) => {
    sql.exec("DELETE FROM profiles WHERE person_id='t-d'");
    finish(begin());
    finish(begin(staff, 1, other));
    change(guest, link(guest));
    const now = iceNow * 1000;
    linkAccount(
      sql,
      guest.userId,
      "t-d",
      { name: "account", number: "account", team: "account" },
      staff.userId,
      now,
    );
    const linked = { ...guest, personId: "t-d" };
    expect(list(linked).events[0]?.personal).toBe(1);
    change(linked, link(linked, red, "match", 1));
    expect(list(linked).events[1]?.personal).toBe(1);
    const stale = link(linked, red, "unmatch", 1);
    unlinkAccount(sql, guest.userId, staff.userId, now + 1);
    expect(() => change(linked, stale)).toThrow(InputError);
    expect(list(guest).events[0]?.personal).toBe(1);
    expect(
      list(guest).events[1]?.prints?.find((p) => p.color === red.color),
    ).toEqual({ ...red, at: 15 });
    expect(report(linked).personal).toHaveLength(0);
    change(guest, link(guest, red, "match", 1));
    expect(list(guest).events[1]?.personal).toBe(1);
  }));

it("separates print identity by session and never infers a different color from a bare number", () =>
  inside(({ begin, finish, link, change, list }) => {
    finish(begin());
    finish(begin(staff, 1, other));
    change(guest, link(guest));
    expect(list(guest).events[0]?.personal).toBe(1);
    expect(list(guest).events[1]?.prints?.find((p) => p.mine)).toBeUndefined();
    for (const changeSet of [
      { number: 100 },
      { number: "0" },
      { color: 0 },
      { color: 17 },
      { color: 1 },
      { color: 4.1 },
      { color: undefined },
      { sessionId: list().events[0]?.id },
    ]) {
      expect(() =>
        change(guest, { ...link(guest, red, "match", 1), ...changeSet }),
      ).toThrow(InputError);
    }
    change(guest, link(guest, blue, "match", 1));
    expect(
      list(guest).events.map((e) => e.prints?.find((p) => p.mine)?.color),
    ).toEqual([4, 9]);
  }));

it("withholds ambiguous automatic matches if the session includes both team kits", () =>
  inside(({ begin, update, list, report, change, link }) => {
    const d = begin();
    expect(
      update({
        action: "complete",
        cache: false,
        result: receipt(d),
        replay: { parts: 1, mapped: true },
        ice: [
          [2000, 0, 1],
          [9000, 0, 1],
        ],
      }).state,
    ).toBe("complete");
    const first = list().events[0];
    expect(first?.prints).toHaveLength(3);
    expect(first?.prints?.some((p) => p.mine || p.taken)).toBe(false);
    expect(report().personal).toHaveLength(0);
    change(player, link(player, sky));
    expect(report().personal.map((f) => f.key)).toEqual(["touch"]);
  }));
