import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { messageSize } from "../src/discord-layout";
import { internalPath } from "../src/hosts";
import type { Message } from "../src/protocol";
import { Training } from "../src/team/coaching/discord-controls";
import { lineup } from "../src/team/coaching/discord-lineup";
import { groupFindings, sharedCounters } from "../src/team/coaching/reads";
import type { Metric } from "../src/team/coaching/topics";
import { type HoneData, honeView } from "../src/team/coaching/view";
import { teamModule } from "../src/team/module";
import { setOverride } from "../src/team/ranks";
import { guildId, interaction, nextId, shown, workshop } from "./helpers";
import { partsOf } from "./message-aggregate";
import { scrimmageFixture } from "./scrimmage-fixture";
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => expect(outbound).not.toHaveBeenCalled());

const now = Date.UTC(2030, 0, 15, 20) / 1000;
const captain = nextId(),
  alternate = nextId(),
  player = nextId();
const why = "tm:me:t:group-why-lines";
const db = <T>(fn: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, ctx) => fn(ctx.storage.sql));

beforeEach(async () => {
  vi.setSystemTime(now * 1000);
  await workshop().bootstrap(guildId);
  await db((sql) => {
    seedTeam(sql, "t");
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1)",
    );
    sql.exec(
      "UPDATE people SET name='Dolo',number=CASE id WHEN 't-a' THEN '0' ELSE '8' END WHERE id IN ('t-a','t-b')",
    );
    sql.exec("UPDATE people SET name='Germaine Park' WHERE id='t-c'");
    sql.exec("UPDATE people SET name='Bea' WHERE id='t-d'");
    sql.exec(
      "INSERT INTO profiles(discord_id,person_id,roles) VALUES(?,'t-c','[]'),(?,'t-d','[]'),(?,'t-a','[]')",
      captain,
      alternate,
      player,
    );
    setOverride(
      sql,
      { administrator: true },
      "t",
      "t-c",
      "captain",
      "test",
      undefined,
      { captainRoleId: "", alternateRoleId: "" },
    );
    setOverride(
      sql,
      { administrator: true },
      "t",
      "t-d",
      "alternate",
      "test",
      undefined,
      { captainRoleId: "", alternateRoleId: "" },
    );
    seedGame(sql, "t", "next", -1, {});
    sql.exec("UPDATE games SET status='scheduled',home=1 WHERE id='next'");
    sql.exec(
      "UPDATE rosters SET state='draft',generator='smartmatch-1',published_slots=NULL WHERE game_id='next'",
    );
    sql.exec(`INSERT INTO availability(game_id,person_id,status,source,set_by,set_at,first_set_at)
      SELECT 'next',id,'in','web','tester',0,0 FROM people`);
    sql.exec(`INSERT INTO roster_slots(game_id,slot,person_id,position,line,rank_used,locked)
      VALUES('next','P1L','t-a','D',1,1,0),('next','P1R','t-b','D',1,1,0),
            ('next','P2L','t-c','D',2,1,0),('next','P2R','t-d','D',2,1,0)`);
  });
});

function film(sql: SqlStorage, day: number) {
  const game = `g${day}`;
  seedGame(sql, "t", game, day, {});
  sql.exec(
    "UPDATE games SET home=1,local_date=date(starts_at,'unixepoch') WHERE id=?",
    game,
  );
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,
      home_ref,away_ref,home_name,away_name,our_side,request,quote,active,coverage)
      SELECT id,team_id,id,id,'own',kind,'staff','complete',ends_at,ends_at,starts_at,ends_at,
        team_id,json_array('name','wolves'),'Team','Wolves','home','{}','{}',1,'{"complete":false,"replay":{"parts":4,"mapped":true}}'
      FROM games WHERE id=?`,
    game,
  );
  sql.exec(
    "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES(?1,0,'t-a',0),(?1,8,'t-b',0),(?1,9,'t-c',0)",
    game,
  );
  return (
    at: number,
    key: Metric,
    observed: number | null,
    unit?: number[],
    jersey?: number,
  ) => {
    const id = crypto.randomUUID();
    sql.exec(
      `INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires)
      VALUES(?,?,?,'rink',?,?,?,95,?)`,
      id,
      game,
      `source-${at}`,
      at - 2,
      at + 2,
      at,
      now + 86400,
    );
    sql.exec(
      `INSERT INTO hone_reads(clip,side,metric,observed,confidence,unit,jersey,at)
      VALUES(?,'home',?,?,0.95,?,?,?)`,
      id,
      key,
      observed,
      unit ? JSON.stringify(unit) : null,
      jersey ?? null,
      at,
    );
    return id;
  };
}

function together(sql: SqlStorage) {
  const recent = film(sql, 1);
  const example = recent(10, "support", 1, [0, 8]);
  const contrast = recent(20, "support", 0, [0, 8]);
  recent(30, "support", null, [0, 8]);
  const privateClip = recent(45, "support", 1, undefined, 0);
  const old = film(sql, 2);
  old(10, "support", 1, [8, 0]);
  old(20, "support", 1, [8, 0]);
  return { example, contrast, privateClip };
}

function exchange(sql: SqlStorage) {
  const clips = together(sql);
  let example = "",
    contrast = "";
  for (const day of [3, 4]) {
    const play = film(sql, day);
    sql.exec(
      "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES(?,7,'t-d',0)",
      `g${day}`,
    );
    for (const at of [10, 20]) {
      const yes = play(at, "retrieval", 1, [8, 9]);
      const no = play(at + 20, "finish", 0, [0, 7]);
      example ||= yes;
      contrast ||= no;
    }
    if (day === 3) play(50, "finish", null, [0, 7]);
  }
  return { ...clips, proposed: example, companion: contrast };
}

function withinLimits(data: Message) {
  expect(messageSize(data).components).toBeLessThanOrEqual(40);
  expect(messageSize(data).text).toBeLessThanOrEqual(4000);
  for (const container of data.components ?? []) {
    if (container.type !== 17) continue;
    const rows = container.components.filter((r) => r.type === 1);
    expect(rows.length).toBeLessThanOrEqual(5);
    for (const row of rows)
      expect(row.components.length).toBeLessThanOrEqual(
        row.components.some((c) => c.type !== 2) ? 1 : 5,
      );
  }
  expect(partsOf(data).lines.join("\n")).not.toMatch(/… \d+ more/);
}

async function open(id = captain, action = why, value?: string, flags = 64) {
  const response: object = await shown(
    await workshop().handle(
      interaction({
        type: 3,
        member: {
          user: { id, username: "Skater" },
          roles: [],
          permissions: "0",
        },
        message: { id: nextId(), flags },
        data: {
          custom_id: action,
          values: value === undefined ? undefined : [value],
        },
      }),
    ),
  );
  const { data, type } = response as { data: Message; type: number };
  expect(data.flags).toBe(32832);
  expect(data.allowed_mentions).toEqual({ parse: [] });
  withinLimits(data);
  const { lines, controls } = partsOf(data);
  const text = lines.join("\n");
  expect(text).not.toMatch(
    /0:45|t-[a-d]\b|P1[LR]|TrainAway|rating|evidenceVersion|Hone\+/i,
  );
  expect(JSON.stringify(data)).not.toMatch(/source-|\/api\/|[.]mp4|[Mm]icros/);
  const links = controls.flatMap((c) =>
    c.url ? [new URL(String(c.url))] : [],
  );
  const drill = controls.find((c) => c.placeholder === "Practice a drill");
  return { type, text, controls, links, drill };
}

const actor = {
  staff: true,
  userId: alternate,
  personId: "t-d",
  teamId: "t",
  guildId,
  now,
  admin: false,
  review: false,
};
const snapshot = () => db((sql) => honeView(sql, actor));

// Exercise the real builders against a partially refreshed projection.
function projected(data: HoneData) {
  const c: Training = Object.create(Training.prototype);
  // A page tells its times in the game's zone, so it asks for the game and the settings.
  const storage = {
    sql: { exec: () => ({ toArray: () => [] }) },
    kv: { get: () => undefined },
  };
  Object.assign(c, { actor, context: { i: {}, core: { storage } }, data });
  const message = lineup(c).data;
  withinLimits(message);
  return partsOf(message);
}

const target = (url: URL) => {
  expect(internalPath(url)).toBe("/apps/gameday/team/hone");
  expect(url.searchParams.get("guild")).toBe(guildId);
  expect(url.searchParams.get("sig")).toBeTruthy();
  const { guild, sig, ...dest } = Object.fromEntries(url.searchParams);
  return dest;
};

describe("Private Discord lineup decisions", () => {
  it("shows the current exact pair, the denominator and two staff examples without a player's separate read", async () => {
    const { example, contrast, privateClip } = await db(together);
    const page = await open(alternate, why, undefined, 0);
    expect(page.type).toBe(4);
    for (const fact of [
      "Pair 1",
      "\\#0 Dolo, \\#8 Dolo",
      "Manual review only",
      "Clear outlets before the pass",
      "3 of 4 retrievals",
      "2 games",
    ])
      expect(page.text).toContain(fact);
    expect(page.text).not.toContain("4 of 5");
    expect(JSON.stringify(page.controls)).not.toContain(privateClip);
    expect(page.links.map(target)).toEqual(
      [example, contrast].map((game) => ({
        team: "t",
        section: "example",
        game,
        detail: "support",
      })),
    );
    const report = (await snapshot()).evidence;
    const visible = groupFindings(report)
      .find((f) => f.key === "support")
      ?.games.flatMap((g) => g.clips.map((c) => c.id));
    expect(visible).toEqual(expect.arrayContaining([example, contrast]));
    expect(visible).not.toContain(privateClip);
    expect(page.drill?.options).toMatchObject([{ value: "1.3s" }]);
    const lesson = await open(alternate, String(page.drill?.custom_id), "1.3s");
    const animated = lesson.controls.find((b) => b.label === "Open it");
    expect(target(new URL(String(animated?.url)))).toEqual({
      team: "t",
      section: "1",
      detail: "3s",
    });
  });

  it("shows a group count instead of a partial pair on a contact block and resolves names afresh for each coach", async () => {
    await db((sql) => {
      together(sql);
      sql.exec(
        "INSERT INTO person_blocks VALUES ('block',?,?,'player',0)",
        player,
        captain,
      );
    });
    const hidden = await open();
    expect(hidden.text).toContain("Pair 1 · 2 skaters");
    expect(hidden.text).not.toMatch(/Dolo|#0|#8/);
    expect((await open(alternate)).text).toContain("\\#0 Dolo, \\#8 Dolo");
    await db((sql) => {
      sql.exec("UPDATE people SET number='0' WHERE id='t-b'");
    });
    const ambiguous = await open(alternate);
    expect(ambiguous.text).toContain("Pair 1 · 2 skaters");
    expect(ambiguous.text).not.toContain("Dolo");
  });

  it("retains the denominator through expiry, then drops the review after a dispute, including after eviction", async () => {
    const { contrast } = await db(together);
    await db((sql) => {
      sql.exec("UPDATE hone_clips SET expires=? WHERE id<>?", now, contrast);
    });
    const one = await open();
    expect(one.links.map(target)).toEqual([
      { team: "t", section: "example", game: contrast, detail: "support" },
    ]);
    expect(one.controls.some((b) => b.label === "Watch contrast")).toBe(true);
    await db((sql) => {
      sql.exec("UPDATE hone_clips SET expires=?", now);
    });
    await evictDurableObject(workshop());
    const none = await open();
    expect(none.text).toContain("3 of 4 retrievals");
    expect(none.links).toEqual([]);
    expect(none.drill).toBeDefined();
    await db((sql) => {
      sql.exec(
        "UPDATE hone_numbers SET disputed=1 WHERE job='g1' AND number=0",
      );
    });
    const removed = await open();
    expect(removed.text).not.toMatch(/Manual review|3 of 4 retrievals/);
    expect(removed.drill).toBeUndefined();
  });

  it("rechecks grants, coaching seat and personal scope on each open while keeping ordinary lineup reasons", async () => {
    await db(together);
    expect((await open(player)).text).toContain("Training unavailable");
    expect((await open(captain, "tm:me:t:train-why-lines")).text).toContain(
      "Lineup unavailable",
    );
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0");
    });
    const plain = await open();
    expect(plain.text).toContain("2 play where they prefer");
    expect(plain.text).not.toMatch(
      /Dolo|Manual review|forecheck|Seen together/,
    );
    expect(plain.links).toEqual([]);
    expect(plain.drill).toBeUndefined();
    expect(plain.controls.map((b) => b.label)).toEqual([
      "Who's in",
      "Group ice",
    ]);
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=1");
      setOverride(
        sql,
        { administrator: true },
        "t",
        "t-c",
        "player",
        "test",
        undefined,
        { captainRoleId: "", alternateRoleId: "" },
      );
    });
    await evictDurableObject(workshop());
    expect((await open()).text).toContain("Training unavailable");
    expect((await open(alternate)).links).toHaveLength(2);
  });

  it("separates reviewed pressure, a contrasting exit and the three-skater setup from automatic ranking", async () => {
    await db((sql) => {
      for (const day of [1, 2, 3]) {
        const play = film(sql, day);
        for (const at of [10, 20, 30]) play(at, "press2", 1);
        play(40, "press1", 0);
        if (day === 3) play(50, "press2", null);
      }
    });
    const page = await open();
    expect(page.text).toContain("Scouting only");
    expect(page.text).toContain("Two forecheckers on 9 of 12 exits");
    expect(page.text).toContain("3 games");
    expect(page.text).not.toMatch(/Manual review|ranking|Dolo/);
    expect(page.links.map(target)).toEqual(
      ["press2", "press1"].map((detail) => ({
        team: "t",
        section: "example",
        game: expect.any(String),
        detail,
      })),
    );
    expect(page.drill?.options).toMatchObject([{ value: "1.3s" }]);
    await db((sql) => {
      sql.exec("UPDATE games SET opponent='Otters' WHERE id='next'");
    });
    const changed = await open();
    expect(changed.text).not.toContain("Scouting only");
    expect(changed.links).toEqual([]);
    expect(changed.drill).toBeUndefined();
  });

  it("opens a confirmed pair at the measured clock without claiming a shift or a coaching decision", async () => {
    await db((sql) => {
      for (const day of [1, 2]) film(sql, day);
      sql.exec(
        `UPDATE hone_studies SET status='ready',home_color=9,away_color=4,motion=?`,
        JSON.stringify({
          jerseys: [0, 8].map((number) => ({
            number,
            color: 9,
            at: 30,
            seconds: 90,
          })),
          pairs: [{ a: 0, b: 8, color: 9, seconds: 60, at: 35.125 }],
        }),
      );
    });
    const page = await open();
    expect(page.text).toContain(
      "Two skaters in view together for 2:00 across 2 dates",
    );
    expect(page.text).toContain("\\#0 Dolo, \\#8 Dolo");
    expect(page.text).not.toMatch(/shift|Manual review|chemistry/i);
    expect(page.links.map(target)).toEqual([
      { team: "t", section: "replays", game: "game-g1", replay: "35.125" },
    ]);
    expect(page.drill).toBeUndefined();
    await db((sql) => {
      sql.exec("UPDATE hone_studies SET home_color=NULL");
    });
    expect((await open()).links).toEqual([]);
  });

  it("shows a proposed reunion only as a comparison, naming the current occupants and leaving the lineup intact", async () => {
    const places = () =>
      db((sql) =>
        sql
          .exec(
            "SELECT slot,person_id,locked FROM roster_slots WHERE game_id='next' ORDER BY slot",
          )
          .toArray(),
      );
    await db((sql) => {
      for (const day of [2, 3]) {
        const play = film(sql, day);
        for (const at of [10, 20]) play(at, "retrieval", 1, [8, 9]);
      }
    });
    const before = await places();
    const page = await open(alternate);
    expect(page.text).toContain("Manual review only");
    expect(page.text).toContain(
      "After swap · Pair 1 · Germaine Park, \\#8 Dolo",
    );
    expect(page.text).not.toContain("\\#0 Dolo");
    expect(page.text).toContain("4 of 4 retrievals");
    expect(page.drill?.options).toMatchObject([{ value: "1.2s" }]);
    expect(page.links.map(target)).toEqual([
      {
        team: "t",
        section: "example",
        game: expect.any(String),
        detail: "retrieval",
      },
    ]);
    expect(await places()).toEqual(before);
  });

  it("keeps the current evidence and both outcomes of the swap with distinct private links", async () => {
    const { example, contrast, proposed, companion, privateClip } =
      await db(exchange);
    const page = await open(alternate);
    expect(page.text).toContain("Current · Pair 1 · \\#0 Dolo, \\#8 Dolo");
    expect(page.text).toContain("3 of 4 retrievals");
    expect(page.text).toContain(
      "After swap · Pair 1 · Germaine Park, \\#8 Dolo",
    );
    expect(page.text).toContain("4 of 4 retrievals");
    expect(page.text).toContain("After swap · Pair 2 · \\#0 Dolo, Bea");
    expect(page.text).toContain("0 of 4 shot attempts · 2 games");
    expect(JSON.stringify(page.controls)).not.toContain(privateClip);
    expect(page.links.slice(0, -1).map(target)).toEqual(
      [
        [example, "support"],
        [contrast, "support"],
        [proposed, "retrieval"],
        [companion, "finish"],
      ].map(([game, detail]) => ({
        team: "t",
        section: "example",
        game,
        detail,
      })),
    );
    const full = page.links.at(-1);
    expect.assert(full);
    expect(internalPath(full)).toBe("/apps/gameday/next");
    expect(Object.fromEntries(full.searchParams)).toEqual({
      team: "t",
      guild: guildId,
      sig: expect.any(String),
      tab: "lineup",
    });
    expect(page.controls.map((c) => c.label)).toEqual(
      expect.arrayContaining(["Group ice", "Who's in", "Open lineup"]),
    );
    expect(page.drill?.options).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ value: "1.3s" }),
        expect.objectContaining({ value: "1.2s" }),
        expect.objectContaining({ value: "6.2s" }),
      ]),
    );
    await db((sql) => {
      sql.exec("UPDATE hone_numbers SET disputed=1 WHERE person_id='t-d'");
    });
    await evictDurableObject(workshop());
    const corrected = await open();
    expect(corrected.text).toContain("After swap · Pair 1");
    expect(corrected.text).not.toMatch(/After swap · Pair 2|shot attempts/);
    expect(JSON.stringify(corrected.controls)).not.toContain(companion);
  });

  it("keeps each pair's own example and contrast when all three groups face the same decision", async () => {
    const { proposed, companion } = await db((sql) => {
      const clips = exchange(sql);
      sql.exec("UPDATE hone_reads SET metric='support'");
      return clips;
    });
    const page = await open(captain, why, undefined, 0);
    expect(page.type).toBe(4);
    expect(page.text).toMatch(/Current · Pair 1 .*\n.*3 of 4 retrievals/);
    expect(page.text).toMatch(/After swap · Pair 1 .*\n.*4 of 4 retrievals/);
    expect(page.text).toMatch(/After swap · Pair 2 .*\n.*0 of 4 retrievals/);
    for (const [clip, label] of [
      [proposed, "Watch example · after swap · pair 1"],
      [companion, "Watch contrast · after swap · pair 2"],
    ] as const) {
      const button = page.controls.find((c) => String(c.url).includes(clip));
      expect(button?.label).toContain(label);
      expect(target(new URL(String(button?.url)))).toEqual({
        team: "t",
        section: "example",
        game: clip,
        detail: "support",
      });
    }
    expect(page.drill?.options).toMatchObject([{ value: "1.3s" }]);
  });

  it("takes thumbs on the suggested swap, with the lineup's own reasons", async () => {
    await db((sql) => {
      exchange(sql);
      sql.exec("DELETE FROM hone_reads WHERE metric<>'finish'");
      sql.exec(
        "UPDATE availability SET timing='late' WHERE game_id='next' AND person_id IN ('t-a','t-b')",
      );
    });
    const id = (page: Awaited<ReturnType<typeof open>>, label: string) =>
      String(page.controls.find((c) => c.label === label)?.custom_id);
    const page = await open();
    const asked = await open(captain, id(page, "Not helpful"));
    expect(asked.text).toContain("What was off?");
    expect(asked.controls.flatMap((c) => (c.label ? [c.label] : []))).toEqual([
      "Wrong position",
      "Not useful",
      "Comment",
      "Back",
    ]);
    const back = await open(captain, id(asked, "Back"));
    expect(back.controls.find((c) => c.label === "Not helpful")?.style).toBe(1);
    expect(
      await db((sql) =>
        sql.exec("SELECT kind, verdict FROM hone_ratings").toArray(),
      ),
    ).toEqual([{ kind: "lineup", verdict: "down" }]);
  });

  it("shows the other pair's misses for a rotation swap with no film-led suggestion", async () => {
    const { companion } = await db((sql) => {
      const clips = exchange(sql);
      sql.exec("DELETE FROM hone_reads WHERE metric<>'finish'");
      sql.exec(
        "UPDATE availability SET timing='late' WHERE game_id='next' AND person_id IN ('t-a','t-b')",
      );
      return clips;
    });
    const data = await snapshot();
    expect(data.draft?.alternative).toEqual({ from: "P1L", to: "P2L" });
    expect(data.draft?.comparison?.review).toBeUndefined();
    expect(data.draft?.comparison?.related).toMatchObject([
      { hits: 0, seen: 4 },
    ]);
    const page = await open();
    expect(page.text).toContain("More even rotation");
    expect(page.text).toContain("After swap · Pair 2 · \\#0 Dolo, Bea");
    expect(page.text).toContain("0 of 4 shot attempts");
    expect(page.drill?.options).toMatchObject([{ value: "6.2s" }]);
    const marker = page.links[0];
    expect.assert(marker);
    expect(target(marker)).toEqual({
      team: "t",
      section: "example",
      game: companion,
      detail: "finish",
    });
    expect(page.controls.some((b) => b.label === "Open lineup")).toBe(true);

    const { draft, evidence } = data;
    expect.assert(draft && evidence);
    evidence.group = [];
    const expired = projected(data);
    expect(expired.lines.join("\n")).toContain("0 of 4 shot attempts");
    expect(JSON.stringify(expired.controls)).not.toContain(companion);
    draft.alternative = null;
    const removed = projected(data);
    expect(removed.lines.join("\n")).not.toMatch(
      /Manual review|After swap|shot attempts/,
    );
    expect(removed.controls.some((b) => b.url || b.type === 3)).toBe(false);
  });

  it("uses only complete viewer-visible destination groups and the current group markers", async () => {
    const { companion, proposed, privateClip } = await db(exchange);
    const data = await snapshot();
    const { draft, draftRoster } = data;
    const other = draft?.comparison?.related?.[0];
    expect.assert(draft && draftRoster && other?.contrast);
    draftRoster.labels = draftRoster.labels.filter(([slot]) => slot !== "P1L");
    other.key = "support";
    other.contrast = { ...other.contrast, game: "g1", clip: privateClip };
    const { lines, controls } = projected(data);
    const body = lines.join("\n");
    expect(body).toContain("Current · Pair 1 · 2 skaters");
    expect(body).toContain("After swap · Pair 1 · Germaine Park, \\#8 Dolo");
    expect(body).toContain("After swap · Pair 2 · 2 skaters");
    expect(body).not.toMatch(/#0|Bea/);
    expect(JSON.stringify(controls)).not.toContain(companion);
    expect(JSON.stringify(controls)).not.toContain(privateClip);
    expect(JSON.stringify(controls)).toContain(proposed);
    for (const other of [
      { plus: false },
      { team: "other" },
      { draft: { ...draft, evidenceVersion: NaN } },
    ]) {
      const denied = projected({ ...data, ...other });
      expect(denied.lines.join("\n")).not.toMatch(
        /After swap|Dolo|Manual review|shot attempts/,
      );
      expect(denied.controls.some((b) => b.url || b.type === 3)).toBe(false);
    }
  });

  it("fits a busy draft without crowding out misses, scouting, practice or navigation", async () => {
    const { companion, proposed } = await db((sql) => {
      const clips = exchange(sql);
      for (const day of [5, 6]) {
        const play = film(sql, day);
        for (const [i, key] of (
          ["support", "finish", "press1", "press2"] as const
        ).entries()) {
          play(100 + i * 30, key, 1, [8, 9]);
          play(110 + i * 30, key, i === 0 ? 1 : 0, [8, 9]);
        }
      }
      for (const day of [7, 8, 9]) {
        const play = film(sql, day);
        for (const at of [10, 20, 30, 40, 50, 60]) play(at, "press2", 1);
        play(70, "press1", 0);
      }
      return clips;
    });
    const data = await snapshot();
    const { draft, draftRoster } = data;
    const related = draft?.comparison?.related;
    expect.assert(related && draft && draftRoster);
    expect(related).toHaveLength(5);
    related.reverse();
    expect(related.at(-1)?.hits).toBe(0);
    // Fill the other lines with long escaped labels and connected facts.
    for (const label of draftRoster.labels)
      if (label[0] === "P1R" || label[0] === "P2L")
        label[1] = label[1].padEnd(60, "_");
    for (const prefix of ["L1", "L2", "L3", "L4", "P3"]) {
      const slots: [string, string] = prefix.startsWith("L")
        ? [`${prefix}C`, `${prefix}W1`]
        : [`${prefix}L`, `${prefix}R`];
      for (const slot of slots) draftRoster.labels.push([slot, "_".repeat(58)]);
      draft.lines?.push({
        slot: slots[0],
        filled: 2,
        locked: 0,
        vacancies: [],
        rotation: [1, 2],
        mixed: true,
        outlet: true,
        connected: { slots, days: 2, seconds: 90, source: "game-g1", at: 0 },
      });
    }
    const { lines, controls } = projected(data);
    const body = lines.join("\n");
    expect(body).toContain("3 of 4 retrievals");
    expect(body).toContain("4 of 4 retrievals");
    expect(body).toContain("4 of 4 retrievals");
    expect(body).toContain("After swap · Pair 2 · \\#0 Dolo, Bea");
    expect(body).toContain("0 of 4 shot attempts");
    expect(body).toContain("Scouting only");
    expect(body).toContain("2 more results");
    expect(controls.some((c) => c.placeholder === "Practice a drill")).toBe(
      true,
    );
    expect(controls.map((c) => c.label)).toEqual(
      expect.arrayContaining([
        "Open lineup",
        "Who's in",
        "Group ice",
        "Watch skaters on line 1",
        "One forechecker",
        "Two forecheckers",
      ]),
    );
    const urls = controls.flatMap((c) => (c.url ? [String(c.url)] : []));
    expect(urls.length).toBeGreaterThan(10);
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls.join("\n")).toContain(proposed);
    expect(urls.join("\n")).toContain(companion);
  });

  it("leaves out whole reasons of a very long lineup, never the end of the page", async () => {
    await db(together);
    const data = await snapshot();
    const { draft, draftRoster } = data;
    expect.assert(draft && draftRoster);
    for (let n = 3; n < 40; n++) {
      const slots: [string, string] = [`P${n}L`, `P${n}R`];
      for (const slot of slots) draftRoster.labels.push([slot, "_".repeat(30)]);
      draft.lines?.push({
        slot: slots[0],
        filled: 2,
        locked: 0,
        vacancies: [],
        rotation: [1, 2],
        mixed: true,
        outlet: true,
        connected: { slots, days: 2, seconds: 90, source: "game-g1", at: 0 },
      });
    }
    // `projected` fails on a page that ends in "… more".
    expect(projected(data).controls.map((c) => c.label)).toContain("Who's in");
  });

  it("offers only the opponent's published scouting marker, never the unpublished pressure key", async () => {
    const first = await db((sql) => {
      let first = "";
      for (const day of [1, 2, 3]) {
        const play = film(sql, day);
        for (const at of [10, 20, 30, 40]) {
          const clip = play(at, "press2", 1);
          first ||= clip;
        }
      }
      sql.exec("DELETE FROM hone_numbers");
      sql.exec(
        `UPDATE hone_jobs SET level='medium',game_id=NULL,our_side=NULL,home_ref=json_array('name','bears'),home_name='Lakers'`,
      );
      sql.exec(`INSERT INTO hone_reads(clip,side,metric,observed,confidence,at)
        SELECT clip,'away','scout4',1,0.98,at FROM hone_reads WHERE metric='press2'`);
      return first;
    });
    const page = await open();
    expect(page.text).toContain("Scouting only");
    expect(page.text).toContain("Two forecheckers on 12 of 12 exits");
    expect(page.links.map(target)).toEqual([
      { team: "t", section: "example", game: first, detail: "scout4" },
    ]);
    const data = await snapshot();
    const opponent = data.evidence?.scouts.find(
      (s) => s.id === data.next?.opponent,
    );
    expect.assert(opponent);
    expect(sharedCounters(opponent)).toHaveLength(1);
    expect(projected(data).controls.some((b) => b.url)).toBe(true);
    // The original staff report still has the clip. The common projection
    // can remove it across cameras without replacing the draft at once.
    opponent.group = [];
    expect(sharedCounters(opponent)).toEqual([]);
    expect(projected(data).controls.some((b) => b.url)).toBe(false);
    await db((sql) => {
      sql.exec("DELETE FROM hone_reads WHERE metric='scout4'");
    });
    const noExample = await open();
    expect(noExample.links).toEqual([]);
    expect(noExample.drill?.options).toMatchObject([{ value: "1.3s" }]);
  });

  it("keeps the zero clock of an authorized dated scrimmage, with no jersey or person in the destination", async () => {
    const date = "2030-01-13";
    await db((sql) => {
      film(sql, 5);
      const report = scrimmageFixture(date);
      sql.exec(
        "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES('t',?,?)",
        date,
        JSON.stringify(report),
      );
      sql.exec(
        "INSERT INTO hone_scrimmage_links VALUES('t',?1,0,'t-a'),('t',?1,8,'t-b')",
        date,
      );
      sql.exec(
        "INSERT INTO hone_scrimmage_colors VALUES('t',?1,0,9),('t',?1,8,9)",
        date,
      );
      sql.exec(
        "UPDATE hone_studies SET status='ready',home_color=9,away_color=4,motion=?",
        JSON.stringify({
          jerseys: [0, 8].map((number) => ({
            number,
            color: 9,
            seconds: 90,
            at: 30,
          })),
          pairs: [{ a: 0, b: 8, color: 9, seconds: 60, at: 0 }],
        }),
      );
    });
    const page = await open();
    expect(page.links.map(target)).toEqual([
      { team: "t", section: "scrimmages", game: date, replay: "0" },
    ]);
    await db((sql) => {
      sql.exec("DELETE FROM hone_scrimmage_colors WHERE number=0");
    });
    const unconfirmed = await open();
    expect(unconfirmed.text).not.toContain("in view together");
    expect(unconfirmed.links).toEqual([]);
  });

  it("requires matching team, game, roster and evidence before showing any names, including version zero", async () => {
    await db(together);
    const data = await snapshot();
    const { draft, draftRoster } = data;
    expect.assert(draft && draftRoster);
    draft.evidenceVersion = 0;
    draftRoster.version = 0;
    expect(projected(data).lines.join("\n")).toContain("\\#0 Dolo, \\#8 Dolo");
    for (const stale of [
      { version: 1 },
      { game: "other" },
      { team: "other" },
      { revision: draft.revision + 1 },
    ]) {
      const { lines } = projected({
        ...data,
        draftRoster: { ...draftRoster, ...stale },
      });
      expect(lines.join("\n")).not.toContain("Dolo");
      expect(lines.join("\n")).toContain("Pair 1 · 2 skaters");
    }
    for (const other of [
      { plus: false },
      { team: "other" },
      { draft: { ...draft, evidenceVersion: NaN } },
    ]) {
      const { lines, controls } = projected({ ...data, ...other });
      expect(lines.join("\n")).not.toMatch(/Dolo|Manual review|retrievals/);
      expect(controls.some((b) => b.url || b.type === 3)).toBe(false);
    }
  });
});
