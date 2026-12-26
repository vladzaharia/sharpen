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
import type { Interaction, Message } from "../src/protocol";
import { SERVER_SIGNATURE } from "../src/server-link";
import { keyOf } from "../src/team/coaching/discord-controls";
import { lessonSession } from "../src/team/coaching/lesson-session";
import { topicLesson } from "../src/team/coaching/lessons";
import { benchCall, unitOf } from "../src/team/coaching/reads";
import { coachingPanel } from "../src/team/coaching/service";
import { topics } from "../src/team/coaching/topics";
import { honeView } from "../src/team/coaching/view";
import { parseTeamId } from "../src/team/discord";
import { teamModule } from "../src/team/module";
import { setOverride } from "../src/team/ranks";
import {
  guildId,
  interaction,
  nextId,
  shown,
  userId,
  workshop,
} from "./helpers";
import { partsOf } from "./message-aggregate";
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => expect(outbound).not.toHaveBeenCalled());

const start = Date.UTC(2030, 0, 15, 20);
const me = userId,
  captain = nextId(),
  alternate = nextId(),
  peer = nextId();
const personal = "tm:me:t:train",
  group = "tm:me:t:group";
const db = <T>(fn: (sql: SqlStorage, storage: DurableObjectStorage) => T) =>
  runInDurableObject(workshop(), (_, ctx) => fn(ctx.storage.sql, ctx.storage));
const actor = (id = me, staff = false) => ({
  guildId,
  userId: id,
  teamId: "t",
  staff,
  review: false,
  admin: false,
  personId:
    id === me
      ? "t-a"
      : id === captain
        ? "t-b"
        : id === alternate
          ? "t-c"
          : "t-d",
  now: Math.floor(Date.now() / 1000),
});
const guide = (id = me, staff = false) =>
  db((sql) => honeView(sql, actor(id, staff)).learning);
const staffRank = (sql: SqlStorage, rank: "player" | "captain") =>
  setOverride(
    sql,
    { administrator: true },
    "t",
    "t-b",
    rank,
    "test",
    undefined,
    { captainRoleId: "", alternateRoleId: "" },
  );
function record(sql: SqlStorage, game: string) {
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,
    home_ref,away_ref,home_name,away_name,our_side,request,quote,active)
    SELECT 'job-'||id,team_id,id,id,'own',kind,'staff','complete',ends_at,ends_at,starts_at,ends_at,
    team_id,json_array('name','wolves'),'Ice Owls','Wolves','home','{}','{}',1 FROM games WHERE id=?`,
    game,
  );
}
function read(
  sql: SqlStorage,
  game: string,
  at: number,
  metric: string,
  observed: number | null,
  number: number | null = null,
) {
  const id = `internal-${game}-${at}`;
  sql.exec(
    `INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires)
    VALUES(?,?,?,'rink',?,?,?,95,?)`,
    id,
    `job-${game}`,
    id,
    at - 2,
    at + 2,
    at,
    start / 1000 + 864000,
  );
  sql.exec(
    "INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at) VALUES(?,?,?,?,0.95,?,?)",
    id,
    metric.startsWith("scout") ? "away" : "home",
    metric,
    observed,
    number,
    at,
  );
}
beforeEach(async () => {
  vi.setSystemTime(start);
  await db((sql, storage) => {
    storage.kv.put("guild-id", guildId);
    seedTeam(sql, "t");
    for (const id of [me, captain, alternate, peer])
      sql.exec(
        "INSERT INTO profiles(discord_id,person_id,roles) VALUES(?,?,'[]')",
        id,
        actor(id).personId,
      );
    staffRank(sql, "captain");
    setOverride(
      sql,
      { administrator: true },
      "t",
      "t-c",
      "alternate",
      "test",
      undefined,
      { captainRoleId: "", alternateRoleId: "" },
    );
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1)",
    );
    seedGame(sql, "t", "past", 1, {});
    seedGame(sql, "t", "next", -1, {});
    sql.exec("UPDATE games SET status='scheduled' WHERE id='next'");
    record(sql, "past");
    sql.exec(
      "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES('job-past',0,'t-a',0),('job-past',9,'t-d',0)",
    );
    read(sql, "past", 5, "touch", 0, 0);
    read(sql, "past", 15, "touch", 1, 0);
    read(sql, "past", 25, "touch", null, 0);
    read(sql, "past", 35, "finish", 0, 9);
    read(sql, "past", 45, "support", 1, 0);
    read(sql, "past", 55, "support", 0);
    read(sql, "past", 65, "scout3", 1);
  });
});

type Choice = {
  label: string;
  value: string;
  description: string;
  default?: boolean;
};
function press(custom_id: string, id = me, value?: string, flags = 64) {
  [custom_id = "", value = value] = custom_id.split("=");
  return interaction({
    type: 3,
    member: { user: { id, username: "Skater" }, roles: [], permissions: "0" },
    message: { id: nextId(), flags },
    data: { custom_id, values: value === undefined ? undefined : [value] },
  });
}
async function handle(i: Interaction) {
  const response: object = await shown(await workshop().handle(i));
  const { data, type } = response as { data: Message; type: number };
  expect([4, 7]).toContain(type);
  expect(data.flags).toBe(32832);
  expect(data.allowed_mentions).toEqual({ parse: [] });
  expect(messageSize(data).components).toBeLessThanOrEqual(40);
  expect(messageSize(data).text).toBeLessThanOrEqual(4000);
  expect(JSON.stringify(data)).not.toMatch(
    /internal-|\.mp4|\/api\/|hone_jobs|[Mm]icros/,
  );
  for (const container of data.components ?? [])
    if (container.type === 17)
      for (const row of container.components)
        if (row.type === 1)
          expect(row.components.length).toBeLessThanOrEqual(5);
  const { lines, controls } = partsOf(data);
  const ids = controls.flatMap((item) =>
    item.custom_id ? [String(item.custom_id)] : [],
  );
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of ids) expect(parseTeamId(id), id).not.toBeNull();
  for (const item of controls)
    if (item.type === 3) {
      const choices = item.options as Choice[];
      expect(choices.length).toBeGreaterThan(0);
      expect(choices.length).toBeLessThanOrEqual(25);
      expect(new Set(choices.map((o) => o.value)).size).toBe(choices.length);
    }
  // The same choice under the name the Hone+ home gives it.
  const now = (name: string) =>
    ({
      Coaching: "Team review",
      TrainAway: "Off the ice",
      Training: "Hone+",
    })[name];
  const named = (name?: string) =>
    controls.find((b) => b.label === name || b.placeholder === name) ??
    controls
      .filter((b) => b.options)
      .flatMap((b) =>
        (b.options as { label: string; value: string }[])
          .filter(
            (o) =>
              o.label === name && String(b.custom_id).endsWith(":train-more"),
          )
          .map(
            (o) =>
              ({ ...b, custom_id: `${b.custom_id}=${o.value}` }) as typeof b,
          ),
      )[0];
  const find = (name: string) => {
    const other = now(name);
    return named(name) ?? (other ? named(other) : undefined);
  };
  const get = (name: string) => {
    const b = find(name);
    if (!b)
      throw Error(`Missing ${name} in ${JSON.stringify({ lines, controls })}`);
    return b;
  };
  return {
    type,
    text: lines.join("\n"),
    has: (name: string) => !!find(name),
    id: (name: string) => String(get(name).custom_id),
    options: (name = "Choose a focus") => get(name).options as Choice[],
    url: (name: string) => new URL(String(get(name).url)),
  };
}
type Page = Awaited<ReturnType<typeof handle>>;
const click = (button: string, id = me, value?: string) =>
  handle(press(button, id, value));
/** The two lists under "More from Hone+", or the page itself without them. */
const under =
  (label: string) =>
  (page: Page, who = me) =>
    page.has("More from Hone+") ? click(page.id(label), who) : page;
const drillsOf = under("Drills and my plan");
/** The whole game, one press past its clip: "Game notes" under More. */
const gameNotes = async (screen: Page, who = me) =>
  screen.has("Game notes") ? click(screen.id("Game notes"), who) : screen;
async function open(id = me, staff = false) {
  const hub = await click(staff ? group : personal, id);
  return click(hub.id(staff ? "Game focus" : "My focus"), id);
}
function choose(page: Page, label: string, who = me, source = "") {
  const item = page
    .options()
    .find((o) => o.label === label && o.description.includes(source));
  expect.assert(item);
  return click(page.id("Choose a focus"), who, item.value);
}
async function shareCue(label = topics.support.name, role = "") {
  const page = await choose(await open(captain, true), label, captain, role);
  const preview = await click(page.id("Set game focus"), captain);
  return click(preview.id("Share with team"), captain);
}
function link(
  page: Page,
  name: string,
  section: string,
  detail?: string,
  staff = false,
  game?: string,
) {
  const url = page.url(name);
  expect(internalPath(url)).toBe(
    staff ? "/apps/gameday/team/hone" : "/apps/player/hone",
  );
  expect(Object.fromEntries(url.searchParams)).toEqual({
    guild: guildId,
    sig: expect.stringMatching(SERVER_SIGNATURE),
    team: "t",
    section,
    ...(detail !== undefined && { detail }),
    ...(game !== undefined && { game }),
  });
}

describe("Private focus in Discord", () => {
  it("shows just the member’s outcomes, alternatives and exact lessons in an ephemeral reply", async () => {
    const page = await handle(press(`${personal}-focus`, me, undefined, 0));
    expect(page.type).toBe(4);
    expect(page.text).toContain("Only you");
    expect(page.options().map((o) => o.label)).not.toContain(
      topics.finish.name,
    );
    const choice = await choose(page, topics.touch.name);
    const cue = topicLesson("touch");
    const data = await guide();
    const card = data?.cards.find((o) => o.key === "touch");
    expect.assert(card && cue && data?.version);
    for (const line of [
      cue.cue,
      cue.check,
      cue.awayFocus,
      topics.touch.observed,
      unitOf("touch", 2),
      "1 of 2",
      "Improve 0:05 and Repeat 0:15",
    ])
      expect(choice.text).toContain(line);
    expect(choice.text).not.toContain("unclear");
    expect(choice.id("Set my focus")).toBe(
      `${personal}-focus-save:${keyOf([card.id, data.version])}`,
    );
    link(choice, "All examples", "focus", card.id);
    link(choice, "Animated lesson", "2", "2s");
    link(choice, "Movement demo", "away", "band-press");
    link(await click(choice.id("OnIce")), "Open it", "2", "2s");
    link(
      await click(choice.id("TrainAway")),
      "Movement demo",
      "away",
      "band-press",
    );
    expect((await click(`${personal}-focus:${card.id}`, peer)).text).toContain(
      "unavailable",
    );
    expect((await click(choice.id("Set my focus"), peer)).text).toContain(
      "Focus changed",
    );
    expect((await guide(peer))?.personal).toBeUndefined();
  });

  it("rebuilds the private view on duplicate delivery and does not resurrect a cleared focus", async () => {
    const page = await choose(await open(), topics.touch.name);
    const request = press(page.id("Set my focus"));
    const [first, duplicate] = await Promise.all([
      handle(request),
      handle(request),
    ]);
    expect(first.text).toEqual(duplicate.text);
    expect(first.has("Clear my focus")).toBe(true);
    expect(first.text).toContain("0 OnIce sessions");
    expect(first.text).toContain("No comparable follow-up yet");
    expect(internalPath(first.url("Open game"))).toBe(
      "/apps/player/games/next",
    );
    expect((await click(page.id("Set my focus"))).text).toContain(
      "Focus changed",
    );
    await evictDurableObject(workshop());
    expect((await handle(request)).text).toBe(first.text);
    expect(
      (await click(first.id("Clear my focus"))).has("Clear my focus"),
    ).toBe(false);
    expect((await handle(request)).has("Clear my focus")).toBe(false);
    expect(
      await db((sql) =>
        sql.exec("SELECT owner,revision,selection FROM hone_focus").toArray(),
      ),
    ).toEqual([{ owner: me, revision: 2, selection: null }]);
    expect(
      await db((sql) =>
        sql.exec("SELECT 1 FROM team_audit WHERE subject='film'").toArray(),
      ),
    ).toEqual([]);
  });
});

describe("Game focus in Discord", () => {
  it("keeps goalie study open but rejects both stages of sharing for a skaters-only scrimmage", async () => {
    await db((sql) => {
      sql.exec(
        `UPDATE hone_jobs SET coverage='{"complete":false,"replay":{"parts":180,"mapped":true}}'`,
      );
      sql.exec(
        "UPDATE hone_studies SET status='ready',lessons=? WHERE source='game-job-past'",
        JSON.stringify({
          plays: [],
          highlights: [{ kind: "shot", before: 3, at: 4, after: 5 }],
        }),
      );
    });
    const lesson = async () =>
      choose(await open(captain, true), "Shot", captain, "Goalie");
    const old = (await lesson()).id("Set game focus");
    const confirm = (await click(old, captain)).id("Share with team");
    await db((sql) => {
      sql.exec("UPDATE games SET kind='scrimmage' WHERE id='next'");
    });
    const view = await lesson();
    link(view, "Animated lesson", "45", "2g", true);
    expect(view.has("TrainAway")).toBe(false);
    expect(view.has("Set game focus")).toBe(false);
    expect(view.text).not.toContain("Your team will see");
    expect(
      (await choose(view, "Shot", captain, "Skater")).has("Set game focus"),
    ).toBe(true);
    const data = await guide(captain, true);
    const card = data?.cards.find(
      (o) => o.kind === "shot" && o.role === "goalie",
    );
    expect.assert(card && data?.version);
    // Old clients could also have valid buttons for this very scrimmage.
    for (const control of [
      old,
      confirm,
      `${group}-focus-review:${keyOf(["preview", card.id, data.version])}`,
      `${group}-focus-save:${keyOf([card.id, data.version])}`,
    ]) {
      const response = await click(control, captain);
      expect(response.has("Share with team")).toBe(false);
      expect(response.text).toContain("Focus changed");
    }
    expect((await guide())?.team).toBeUndefined();
    const mine = await choose(await open(), "Shot", me, "Goalie");
    expect((await click(mine.id("Set my focus"))).has("Clear my focus")).toBe(
      true,
    );
    expect((await shareCue()).has("Clear game focus")).toBe(true);
    const saved = await guide();
    expect(saved?.personal?.id).toBe(card.id);
    expect(saved?.team?.id).toBe(
      data.cards.find((c) => c.key === "support")?.id,
    );
  });

  it("shares only after explicit confirmation, binds both stages to the current actor, and counts the write once", async () => {
    const a = await open(captain, true);
    expect(a.has("Set my focus")).toBe(false);
    expect(a.options().map((o) => o.label)).not.toContain(topics.touch.name);
    expect(a.options().map((o) => o.label)).not.toContain(topics.finish.name);
    const choice = await choose(a, topics.support.name, captain);
    expect(choice.text).toContain("0 of 1");
    expect(choice.text).not.toMatch(/0:45|1 of 2|OnIce sessions/);
    link(choice, "Animated lesson", "1", "3s", true);
    const url = choice.url("Open game");
    expect(internalPath(url)).toBe("/apps/gameday/next");
    expect(url.searchParams.get("tab")).toBe("game");
    const preview = choice.id("Set game focus");
    const confirm = await click(preview, captain);
    expect(confirm.text).toContain("Your team will see");
    expect(confirm.text).toContain(topics.support.action);
    expect((await click(confirm.id("Cancel"), captain)).text).toBe(choice.text);
    expect(
      (await click(preview.replace("-review:", "-save:"), captain)).text,
    ).toContain("Focus changed");
    const share = confirm.id("Share with team");
    const data = await guide(captain, true);
    const card = data?.cards.find((o) => o.key === "support");
    expect.assert(card && data?.version);
    expect(share).toBe(`${group}-focus-save:${keyOf([card.id, data.version])}`);
    expect((await click(share, alternate)).text).toContain("Focus changed");
    expect((await click(share, me)).text).toContain("Training unavailable");
    expect((await guide())?.team).toBeUndefined();
    const request = press(share, captain);
    const [saved, repeat] = await Promise.all([
      handle(request),
      handle(request),
    ]);
    expect(saved.has("Clear game focus")).toBe(true);
    expect(repeat.text).toEqual(saved.text);
    await evictDurableObject(workshop());
    expect((await handle(request)).text).toEqual(saved.text);
    expect(
      await db((sql) =>
        sql.exec("SELECT game_id,revision FROM hone_game_focus").toArray(),
      ),
    ).toEqual([{ game_id: "next", revision: 1 }]);
    expect(
      await db((sql) =>
        sql
          .exec("SELECT actor_id FROM team_audit WHERE subject='film'")
          .toArray(),
      ),
    ).toEqual([{ actor_id: captain }]);
    const player = await open(peer);
    expect(player.text).toContain("Shared with your team");
    expect(player.has("Clear game focus")).toBe(false);
    expect(internalPath(player.url("Open game"))).toBe(
      "/apps/player/games/next",
    );
    link(player, "All examples", "focus", card.id);
    const privatePage = await click(player.id("Set my focus"), peer);
    expect(privatePage.has("Clear my focus")).toBe(true);
    const shared = await click(privatePage.id("Game focus"), peer);
    link(shared, "All examples", "focus", "team");
    link(privatePage, "All examples", "focus", card.id);
    expect(shared.text).not.toContain("TrainAway workout");
    expect(shared.has("Clear my focus")).toBe(false);
    expect((await click(shared.id("My focus"), peer)).text).toBe(
      privatePage.text,
    );

    const page = await open(alternate, true);
    const clear = await click(page.id("Clear game focus"), alternate);
    expect(clear.text).toContain("everyone on the team");
    expect((await guide())?.team?.id).toBe(card.id);
    await click(clear.id("Clear for team"), alternate);
    expect((await guide())?.team).toBeUndefined();
    expect((await guide(peer))?.personal?.id).toBe(card.id);
    expect((await handle(request)).has("Clear game focus")).toBe(false);
    expect(
      await db((sql) =>
        sql.exec("SELECT revision,selection FROM hone_game_focus").one(),
      ),
    ).toEqual({ revision: 2, selection: null });
  });

  it("resolves goalie and skater counters separately and refuses an intervening team decision", async () => {
    const a = await open(captain, true);
    const goalie = await choose(a, topics.scout3.name, captain, "Goalie");
    const skater = await choose(
      await open(alternate, true),
      topics.scout3.name,
      alternate,
      "Skater",
    );
    link(goalie, "Animated lesson", "7", "3g", true);
    expect(goalie.has("Movement demo")).toBe(false);
    link(skater, "Animated lesson", "34", "2s", true);
    expect(goalie.text).toContain(topicLesson("scout3", true)?.cue);
    expect(goalie.text).not.toContain(topics.scout3.action);
    const pending = await click(goalie.id("Set game focus"), captain);
    const other = await click(skater.id("Set game focus"), alternate);
    await click(other.id("Share with team"), alternate);
    for (const id of [
      pending.id("Share with team"),
      goalie.id("Set game focus"),
    ])
      expect((await click(id, captain)).text).toContain("Focus changed");
    expect((await open(captain, true)).text).toContain(topics.scout3.action);
    const replacement = await choose(
      await open(captain, true),
      topics.scout3.name,
      captain,
      "Goalie",
    );
    const confirm = await click(replacement.id("Set game focus"), captain);
    expect(confirm.text).toContain("replaces");
    await db((sql) => {
      sql.exec("UPDATE games SET starts_at=starts_at+1 WHERE id='next'");
    });
    expect(
      (await click(confirm.id("Share with team"), captain)).text,
    ).toContain("Focus changed");
    expect((await guide())?.team).toBeUndefined();
  });

  it("keeps the previous opponent’s exact card on the recap after it leaves the picker", async () => {
    const choice = await choose(
      await open(captain, true),
      topics.scout3.name,
      captain,
      "Goalie",
    );
    const confirm = await click(choice.id("Set game focus"), captain);
    await click(confirm.id("Share with team"), captain);
    vi.setSystemTime(start + 2 * 86400000);
    await db((sql) => {
      sql.exec("UPDATE games SET status='final' WHERE id='next'");
    });
    const buttons = [];
    for (const [id, staff] of [
      [captain, true],
      [me, false],
    ] as const) {
      const data = await guide(id, staff);
      const previous = data?.recap?.card;
      expect.assert(previous);
      expect(data?.cards.map((c) => c.id)).not.toContain(previous.id);
      const button = (await open(id, staff)).id("Game recap");
      buttons.push({ button, id });
      const recap = await click(button, id);
      link(recap, "All examples", "focus", "recap", staff);
      link(recap, "Animated lesson", "7", "3g", staff);
      expect(recap.text).toContain(previous.lesson.cue);
      expect(recap.has("Set game focus")).toBe(false);
      expect(recap.has("Set my focus")).toBe(false);
    }
    await db((sql) => {
      sql.exec("UPDATE games SET status='cancelled' WHERE id='next'");
    });
    for (const { button, id } of buttons)
      expect((await click(button, id)).text).toContain("unavailable");
  });

  it("shows the dated baseline and next comparable review on the team recap without assigning an actor", async () => {
    const choice = await choose(
      await open(captain, true),
      topics.support.name,
      captain,
    );
    const confirm = await click(choice.id("Set game focus"), captain);
    await click(confirm.id("Share with team"), captain);
    vi.setSystemTime(start + 2 * 86400000);
    await db((sql) => {
      sql.exec("UPDATE games SET status='final' WHERE id='next'");
      record(sql, "next");
      read(sql, "next", 21, "support", 1);
      read(sql, "next", 31, "support", null);
    });
    for (const [id, staff] of [
      [captain, true],
      [me, false],
    ] as const) {
      const page = await open(id, staff);
      const recap = await click(page.id("Game recap"), id);
      const data = await guide(id, staff);
      const previous = data?.recap;
      expect.assert(previous);
      expect(data?.cards.map((c) => c.id)).toContain(previous.card.id);
      link(recap, "All examples", "focus", "recap", staff);
      for (const line of [
        "Starting point",
        "0 of 1",
        "Latest",
        "1 of 1",
        "0:21",
        "0:55",
      ])
        expect(recap.text).toContain(line);
      expect(recap.text).not.toMatch(/0:45|OnIce session|improv|better|Player/);
      expect(recap.has("Set game focus")).toBe(false);
      expect(recap.has("Set my focus")).toBe(false);
      expect(recap.has("Clear game focus")).toBe(false);
      expect(recap.url("Open game").pathname).toMatch(/\/next$/);
    }
  });
});

describe("Discord coaching recordings", () => {
  it("opens goalie findings from Full coaching and keeps the skater route", async () => {
    await db((sql) => {
      sql.exec("UPDATE hone_numbers SET goalie=1 WHERE number=9");
      sql.exec("UPDATE hone_reads SET metric='goalieSet' WHERE jersey=9");
    });
    const skater = await click((await click(personal)).id("Coaching"));
    link(skater, "Full coaching", "coaching");
    const goalies = await click(
      (await drillsOf(await click(personal, peer), peer)).id("Goalies"),
      peer,
    );
    const goalie = await click(goalies.id("Goalie coaching"), peer);
    expect(goalie.text).toContain(topics.goalieSet.name);
    link(goalie, "Full coaching", "goalies", "findings");
    const bench = await click(group, captain);
    const team = await click(bench.id("Coaching"), captain);
    link(team, "Full coaching", "coaching", undefined, true);
    const net = await click(bench.id("Goalies"), captain);
    const reports = await click(net.id("Goalie coaching"), captain);
    const keeper = reports
      .options("Choose a report")
      .find((o) => o.label.includes("Player t-d"));
    expect.assert(keeper);
    const individual = await click(
      reports.id("Choose a report"),
      captain,
      keeper.value,
    );
    expect(individual.text).toContain(topics.goalieSet.name);
    expect(individual.has("Game focus")).toBe(false);
    link(individual, "Full coaching", "goalies", "findings", true);
  });

  async function earlierRecording() {
    await db((sql) => {
      seedGame(sql, "t", "early-2", 2, {});
      record(sql, "early-2");
      sql.exec(
        "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES('job-early-2',0,'t-a',0)",
      );
      read(sql, "early-2", 13, "support", 0, 0);
      read(sql, "early-2", 23, "support", 1);
    });
  }

  async function footage(id: string, staff: boolean, game = "early-2") {
    const hub = await click(staff ? group : personal, id);
    const report = await click(hub.id("Coaching"), id);
    const dates = report.options("Footage");
    expect(dates.map((o) => o.value)).toEqual([
      "all",
      keyOf("past"),
      keyOf("early-2"),
    ]);
    const selected = dates.find((o) => o.value === keyOf(game));
    expect.assert(selected);
    const date = await click(report.id("Footage"), id, selected.value);
    if (date.has("Findings")) return click(date.id("Findings"), id, "support");
    return date;
  }

  for (const [role, id, staff] of [
    ["player", me, false],
    ["captain", captain, true],
    ["alternate", alternate, true],
  ] as const)
    it(`keeps the ${role}’s earlier support example separate from the newer game and the other report`, async () => {
      await earlierRecording();
      const date = await footage(id, staff);
      expect(date.text).toContain(topics.support.name);
      expect(date.text).toContain(staff ? "1 of 1" : "0 of 1");
      const card = (await guide(id, staff))?.cards.find(
        (o) =>
          o.key === "support" && o.source === (staff ? "team" : "personal"),
      );
      expect.assert(card);
      expect(card.samples.map((s) => s.game)).toEqual(["past", "early-2"]);
      const page = await click(date.id(staff ? "Game focus" : "My focus"), id);
      expect(page.text).toContain(staff ? "0:23" : "0:13");
      expect(page.text).toContain(staff ? "1 of 1" : "0 of 1");
      expect(page.text).not.toMatch(
        staff ? /0:13|0:45|0:55/ : /0:23|0:45|0:55/,
      );
      link(page, "All examples", "focus", card.id, staff, "early-2");
      const selected = page.options().find((o) => o.default);
      expect.assert(selected);
      const again = await click(page.id("Choose a focus"), id, selected.value);
      expect(again.text).toBe(page.text);
      link(again, "All examples", "focus", card.id, staff, "early-2");
      const recent = await footage(id, staff, "past");
      expect(recent.text).toContain(staff ? "0 of 1" : "1 of 1");
      const latest = await click(
        recent.id(staff ? "Game focus" : "My focus"),
        id,
      );
      expect(latest.text).toContain(staff ? "0:55" : "0:45");
      expect(latest.text).not.toContain(staff ? "0:45" : "0:55");
      link(latest, "All examples", "focus", card.id, staff, "past");
    });

  it("lets a player study the team recording separately from their private finding on that date", async () => {
    await earlierRecording();
    const report = await click((await click(personal)).id("Coaching"));
    const team = report
      .options("Choose a report")
      .find((o) => o.value === keyOf({ kind: "team" }));
    expect.assert(team);
    const groupReport = await click(
      report.id("Choose a report"),
      me,
      team.value,
    );
    const earlier = await click(
      groupReport.id("Footage"),
      me,
      keyOf("early-2"),
    );
    const page = await click(earlier.id("My focus"));
    const card = (await guide())?.cards.find(
      (o) => o.source === "team" && o.key === "support",
    );
    expect.assert(card);
    expect(page.text).toContain("Team · Skater");
    expect(page.text).toContain("1 of 1");
    expect(page.text).toContain("0:23");
    expect(page.text).not.toMatch(/0:13|0:45|0:55|Reviews/);
    link(page, "All examples", "focus", card.id, false, "early-2");
  });

  it("rejects a changed sample without falling back to the latest game", async () => {
    await earlierRecording();
    const mine = (await footage(me, false)).id("My focus");
    const team = (await footage(captain, true)).id("Game focus");
    await db((sql) => {
      read(sql, "early-2", 33, "support", 1, 0);
      read(sql, "early-2", 43, "support", 0);
    });
    for (const [button, id] of [
      [mine, me],
      [team, captain],
    ] as const) {
      const stale = await click(button, id);
      expect(stale.text).toContain("unavailable");
      expect(stale.has("All examples")).toBe(false);
    }
  });

  it("rejects stale buttons and menu choices after the recording is cancelled", async () => {
    await earlierRecording();
    const earlier = await footage(alternate, true);
    const pending = earlier.id("Game focus");
    const page = await click(pending, alternate);
    const selected = page.options().find((o) => o.default);
    expect.assert(selected);
    await db((sql) => {
      sql.exec("UPDATE games SET status='cancelled' WHERE id='early-2'");
    });
    await evictDurableObject(workshop());
    for (const cancelled of [
      await click(pending, alternate),
      await click(page.id("Choose a focus"), alternate, selected.value),
      await click(earlier.id("Footage"), alternate, keyOf("early-2")),
    ]) {
      expect(cancelled.text).toContain("unavailable");
      expect(cancelled.has("All examples")).toBe(false);
    }
  });
});

describe("Discord game cues", () => {
  it("links the current reviewed draft only from the bench and rechecks the seat and lineup on open", async () => {
    expect((await click(`${group}-prep`, captain)).has("Why these lines")).toBe(
      false,
    );
    await db((sql) => {
      sql.exec(
        "UPDATE rosters SET state='draft',generator='smartmatch-1',published_slots=NULL WHERE game_id='next'",
      );
      sql.exec(`INSERT INTO availability(game_id,person_id,status,source,set_by,set_at,first_set_at)
        SELECT 'next',id,'in','web','tester',0,0 FROM people`);
      sql.exec(`INSERT INTO roster_slots(game_id,slot,person_id,position,line,rank_used,locked)
        VALUES('next','P1L','t-a','D',1,1,0),('next','P1R','t-d','D',1,1,0),
              ('next','P2L','t-b','D',2,1,0),('next','P2R','t-c','D',2,1,0)`);
      for (const day of [2, 3]) {
        const game = `pair${day}`;
        seedGame(sql, "t", game, day, {});
        record(sql, game);
        sql.exec(
          "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES(?1,0,'t-a',0),(?1,9,'t-d',0)",
          `job-${game}`,
        );
        for (const at of [10, 20]) read(sql, game, at, "retrieval", 1);
        sql.exec(
          "UPDATE hone_reads SET unit='[0,9]' WHERE clip IN (SELECT id FROM hone_clips WHERE job=?)",
          `job-${game}`,
        );
      }
    });
    expect(
      await db((sql) => honeView(sql, actor(captain, true)).draft?.units),
    ).toMatchObject([{ slots: ["P1L", "P1R"], games: 2, hits: 4, seen: 4 }]);
    const bench = await click(`${group}-prep`, captain);
    const why = bench.id("Why these lines");
    const rationale = await click(why, alternate);
    expect(rationale.text).toContain("Why these lines");
    expect(rationale.id("Manage game")).toBe("tm:game:next:manage");
    expect(rationale.text).not.toMatch(
      /t-[a-d]|0:45|OnIce session|TrainAway workout/,
    );
    for (const id of [me, captain])
      expect((await click(`${personal}-prep`, id)).has("Why these lines")).toBe(
        false,
      );
    expect((await click(why)).text).toContain("Training unavailable");
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0 WHERE team_id='t'");
    });
    expect(
      (await click(`${group}-prep`, alternate)).has("Why these lines"),
    ).toBe(false);
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=1 WHERE team_id='t'");
    });
    await db((sql) => staffRank(sql, "player"));
    expect((await click(why, captain)).text).toContain("Training unavailable");
    await db((sql) => {
      sql.exec("UPDATE rosters SET paused=1 WHERE game_id='next'");
    });
    expect((await click(why, alternate)).text).toContain("Lineup unavailable");
    expect(
      (await click(`${group}-prep`, alternate)).has("Why these lines"),
    ).toBe(false);
  });

  it("puts the saved lesson first, keeps the game cue separate and never sends the private cue to the bench", async () => {
    const mine = await choose(await open(), topics.touch.name);
    await click(mine.id("Set my focus"));
    await shareCue();
    const prep = await click(`${personal}-prep`);
    expect(prep.text).toContain("My focus");
    expect(prep.text).toContain("Game focus");
    for (const key of ["touch", "support"] as const)
      expect(prep.text.split(topics[key].action)).toHaveLength(2);
    expect(prep.options("Practice a drill").map((o) => o.value)).toEqual([
      "2.2s",
      "1.3s",
      "34.2s",
    ]);
    expect((await click(prep.id("My focus"))).has("Clear my focus")).toBe(true);
    const shared = await click(prep.id("Game focus"));
    link(shared, "All examples", "focus", "team");
    expect(shared.text).toContain("Shared with your team");
    expect(shared.text).not.toMatch(/0:45|OnIce session|TrainAway workout/);
    expect(prep.has("Why these lines")).toBe(false);
    const bench = await click(`${group}-prep`, alternate);
    expect(bench.text.split(topics.support.action)).toHaveLength(2);
    expect(bench.text).toContain("0 of 1");
    expect(bench.text).not.toContain(topics.touch.action);
    expect(bench.has("My focus")).toBe(false);
    expect(bench.options("Practice a drill")[0]?.value).toBe("1.3s");
    const benchFocus = await click(bench.id("Game focus"), alternate);
    expect(benchFocus.has("Clear game focus")).toBe(true);
    const team = (await guide(alternate, true))?.team;
    expect.assert(team);
    link(benchFocus, "All examples", "focus", team.id, true);
    expect((await click(bench.id("Game focus"), me)).text).toContain(
      "Training unavailable",
    );
    const teammate = await click(`${personal}-prep`, peer);
    expect(teammate.text).not.toContain(topics.touch.action);
    expect(teammate.has("My focus")).toBe(false);
    expect((await click(`${personal}-report`)).has("Game recap")).toBe(false);
    await db((sql) => {
      sql.exec("UPDATE games SET starts_at=starts_at+60 WHERE id='next'");
    });
    expect((await click(prep.id("Game focus"))).text).toContain("unavailable");
    expect((await click(bench.id("Game focus"), alternate)).text).toContain(
      "unavailable",
    );
    expect((await click(`${personal}-prep`)).has("Game focus")).toBe(false);
  });

  it("shows one saved decision even when a player and the team chose the same lesson", async () => {
    await shareCue();
    const page = await open(peer);
    await click(page.id("Set my focus"), peer);
    const prep = await click(`${personal}-prep`, peer);
    expect(prep.text.split(topics.support.action)).toHaveLength(2);
    expect(prep.has("My focus")).toBe(true);
    expect(prep.has("Game focus")).toBe(false);
    expect((await click(prep.id("My focus"), peer)).has("Game focus")).toBe(
      true,
    );
  });

  it("keeps a saved goalie response off a skater's personal prep and distinct from the skater counter on the bench", async () => {
    const goalie = await choose(await open(), topics.scout3.name, me, "Goalie");
    await click(goalie.id("Set my focus"));
    const prep = await click(`${personal}-prep`);
    const cue = topicLesson("scout3", true);
    expect.assert(cue);
    expect(prep.text).not.toContain(cue.cue);
    expect(prep.has("My focus")).toBe(false);
    await shareCue(topics.scout3.name, "Goalie");
    const bench = await click(`${group}-prep`, captain);
    expect(bench.text).toContain("Goalie focus");
    expect(bench.text.split(cue.cue)).toHaveLength(2);
    expect(bench.text.split(benchCall("scout3"))).toHaveLength(2);
    expect(bench.text).toContain("Cover the slot pass.");
    expect(bench.text).not.toContain(topics.scout3.action);
    expect(bench.options("Practice a drill")[0]?.value).toBe("7.3g");
    const skater = await click(`${personal}-prep`);
    expect(
      skater.options("Practice a drill").map((o) => o.value),
    ).not.toContain("7.3g");
    expect(skater.has("My focus")).toBe(false);
  });

  it("opens the selected private decision from its own date and goes to the team recap only on the finished fixture", async () => {
    await shareCue();
    const mine = await choose(await open(), topics.touch.name);
    await click(mine.id("Set my focus"));
    vi.setSystemTime(start + 2 * 86400000);
    await db((sql) => {
      sql.exec("UPDATE games SET status='final' WHERE id='next'");
      record(sql, "next");
      sql.exec(
        "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES('job-next',0,'t-a',0)",
      );
      read(sql, "next", 12, "touch", 1, 0);
      // [13,17) overlaps the private [10,14) window. Only the later
      // disjoint example belongs to a shareable game recap.
      read(sql, "next", 15, "support", 1);
      read(sql, "next", 20, "support", 1);
      seedGame(sql, "t", "later", -3, {});
      sql.exec("UPDATE games SET status='scheduled' WHERE id='later'");
    });
    const review = await click(`${personal}-report`);
    expect(review.text).toContain("My progress");
    expect(review.text).toContain(topicLesson("touch")?.check);
    const history = await click(review.id("My focus"));
    expect(history.text).toContain("0:12");
    expect(history.url("Open game").pathname).toMatch(/\/next$/);
    link(history, "Animated lesson", "2", "2s");
    for (const [id, scope] of [
      [me, personal],
      [captain, group],
    ] as const) {
      const report = await click(`${scope}-report`, id);
      expect(report.text.split(topics.support.action)).toHaveLength(2);
      const recap = await click(report.id("Game recap"), id);
      expect(recap.text).toContain("0:55");
      expect(recap.text).toContain("0:20");
      expect(recap.text).not.toMatch(
        /0:12|0:15|OnIce session|TrainAway workout/,
      );
      if (scope === group) {
        expect(report.has("My focus")).toBe(false);
        expect(report.text).not.toContain(topics.touch.name);
      }
      const old = await gameNotes(
        await click(report.id("Choose a game"), id, keyOf("past")),
        id,
      );
      expect(old.has("Game recap")).toBe(false);
      expect(old.text).not.toContain("My progress");
      if (scope === personal) {
        const support = await click(old.id("Choose a finding"), id, "support");
        const detail = await click(support.id("My focus"), id);
        expect(detail.text).toContain("0:45");
        expect(detail.text).not.toContain("0:55");
        link(detail, "Animated lesson", "1", "3s");
        const earlier = await click(old.id("Choose a finding"), id, "touch");
        const original = await click(earlier.id("My focus"), id);
        expect(original.text).toContain("0:05");
        expect(original.text).not.toContain("0:12");
        const picked = original.options().find((o) => o.default);
        expect.assert(picked);
        expect(picked.description).toContain("0:05");
        expect(
          (await click(original.id("Choose a focus"), id, picked.value)).text,
        ).toBe(original.text);
        expect(original.has("Open game")).toBe(false);
        expect(original.has("Set my focus")).toBe(false);
      }
    }
    await db((sql) => {
      sql.exec("UPDATE games SET status='cancelled' WHERE id='next'");
    });
    expect((await click(review.id("Game recap"))).text).toContain(
      "unavailable",
    );
    expect((await click(review.id("My focus"))).text).toContain("unavailable");
  });

  it("defaults to the saved personal decision on a follow-up with several findings, while keeping the picker independent", async () => {
    const cue = await choose(await open(), topics.support.name, me, "Reviews");
    await click(cue.id("Set my focus"));
    vi.setSystemTime(start + 2 * 86400000);
    await db((sql) => {
      sql.exec("UPDATE games SET status='final' WHERE id='next'");
      record(sql, "next");
      sql.exec(
        "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES('job-next',0,'t-a',0)",
      );
      read(sql, "next", 12, "support", 1, 0);
      read(sql, "next", 24, "touch", 0, 0);
    });
    const review = await click(`${personal}-report`);
    expect(review.text).toContain("My progress");
    expect(
      review.options("Choose a finding").find((o) => o.default)?.value,
    ).toBe("support");
    const saved = await click(review.id("My focus"));
    expect(saved.text).toContain("0:12");
    expect(saved.text).toContain("0:45");
    expect(saved.text).not.toContain("0:24");
    link(saved, "Animated lesson", "1", "3s");
    const other = await click(review.id("Choose a finding"), me, "touch");
    const alternative = await click(other.id("My focus"));
    expect(alternative.text).toContain("0:24");
    link(alternative, "Animated lesson", "2", "2s");
    expect((await guide())?.personal?.latest?.game).toBe("next");
  });

  it("keeps a privately saved team cue available for practice without attributing the team sample to the player", async () => {
    const cue = await choose(await open(), topics.support.name, me, "Team");
    await click(cue.id("Set my focus"));
    vi.setSystemTime(start + 2 * 86400000);
    await db((sql) => {
      sql.exec("UPDATE games SET status='final' WHERE id='next'");
      record(sql, "next");
      read(sql, "next", 22, "support", 1);
    });
    const review = await click(`${personal}-report`);
    expect(review.text).toContain("My progress");
    expect(review.has("That's not me")).toBe(false);
    expect(review.has("Game recap")).toBe(false);
    const saved = await click(review.id("My focus"));
    expect(saved.text).toContain("Team · Skater");
    expect(saved.text).toContain("0:22");
    expect(saved.text).not.toContain("0:45");
    link(saved, "Animated lesson", "1", "3s");
    expect((await click(review.id("My focus"), peer)).text).toContain(
      "unavailable",
    );
    expect((await click(`${group}-report`, captain)).text).not.toContain(
      "My progress",
    );
    await click(saved.id("Clear my focus"));
    expect((await click(review.id("My focus"))).text).toContain("unavailable");
  });

  it("offers a recap without a private report, without a dispute or a fabricated result", async () => {
    await shareCue();
    vi.setSystemTime(start + 2 * 86400000);
    for (const [id, scope] of [
      [me, personal],
      [alternate, group],
    ] as const) {
      const report = await click(`${scope}-report`, id);
      expect(report.has("Game recap")).toBe(true);
      expect(report.has("That's not me")).toBe(false);
      expect(report.has("My focus")).toBe(false);
      expect(report.has("Full review")).toBe(false);
      expect(report.text).not.toContain("0 of 1");
      expect((await click(report.id("Game recap"), id)).text).toContain(
        "No comparable follow-up yet",
      );
    }
  });
});

describe("The review's own picture", () => {
  const stored = () =>
    db((sql) =>
      sql
        .exec<{ response: string }>(
          "SELECT response FROM replies ORDER BY rowid DESC LIMIT 1",
        )
        .toArray()
        .map((r) => r.response)
        .join(),
    );
  const review = async () => {
    const hub = await click(personal);
    return click(hub.id("Reviews"));
  };

  it("draws the topic's own play, and never a still", async () => {
    await db((sql) => {
      sql.exec(
        "UPDATE hone_clips SET stills=json_array(json_array(at,'l',0,10)) WHERE job='job-past'",
      );
    });
    expect((await review()).text).toContain("### ");
    const reply = await stored();
    expect(reply).toContain('"face":"play"');
    expect(reply).toContain("attachment://");
    expect(reply).not.toMatch(/still/);
  });

  it("says nothing of reviews or Hone+ to a member without it", async () => {
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0");
    });
    const home = await shown(await workshop().handle(press(personal)));
    expect(JSON.stringify(home)).not.toMatch(/Hone\+|[Rr]eview|[Cc]lip/);
  });
});

describe("Focus authorization and changes", () => {
  it("keeps basic training intact while every switch and a missing grant independently remove all focus controls", async () => {
    const before = await open();
    const pending = await click(
      (await open(captain, true)).id("Set game focus"),
      captain,
    );
    for (const setup of [
      "UPDATE team_hone SET plus_granted=0",
      "UPDATE team_hone SET plus_enabled=0",
      "UPDATE team_hone SET enabled=0",
      "INSERT INTO server_hone(id,enabled) VALUES(1,0)",
      "DELETE FROM team_hone",
    ]) {
      await db((sql) => {
        sql.exec(setup);
      });
      const basic = await click(personal);
      expect(basic.has("My focus")).toBe(false);
      expect(basic.has("More training")).toBe(true);
      expect((await click(group, captain)).has("Game focus")).toBe(false);
      const refused = await click(before.id("Set my focus"));
      expect(refused.text).toContain("Focus unavailable");
      expect(refused.has("All examples")).toBe(false);
      expect(
        (await click(pending.id("Share with team"), captain)).text,
      ).toContain("Focus unavailable");
      await db((sql) => {
        sql.exec(
          "UPDATE team_hone SET enabled=1,plus_enabled=1,plus_granted=1; DELETE FROM server_hone",
        );
      });
    }
    expect(
      await db((sql) =>
        sql
          .exec(
            "SELECT 1 FROM hone_game_focus UNION ALL SELECT 1 FROM hone_focus",
          )
          .toArray(),
      ),
    ).toEqual([]);
  });

  it("rechecks a lost coaching seat and team membership even on a successful replay", async () => {
    const selection = await open(captain, true);
    const confirmation = await click(selection.id("Set game focus"), captain);
    const request = press(confirmation.id("Share with team"), captain);
    const manager = press(confirmation.id("Share with team"));
    expect.assert(manager.member);
    manager.member.permissions = "8";
    expect((await handle(manager)).text).toContain("Training unavailable");
    await db((sql) => {
      staffRank(sql, "player");
    });
    expect((await handle(request)).text).toContain("Training unavailable");
    expect((await guide())?.team).toBeUndefined();
    await db((sql) => {
      staffRank(sql, "captain");
    });
    expect((await handle(request)).has("Clear game focus")).toBe(true);
    await db((sql) => {
      staffRank(sql, "player");
    });
    await evictDurableObject(workshop());
    expect((await handle(request)).text).toContain("Training unavailable");
    const page = await open();
    await db((sql) => {
      sql.exec("DELETE FROM team_players WHERE person_id='t-a'");
    });
    expect((await click(page.id("Set my focus"))).text).toContain(
      "Training unavailable",
    );
  });

  it("rejects malformed picks, revoked individual evidence, stale web edits and a changed example", async () => {
    const old = await open();
    const picker = old.id("Choose a focus");
    expect((await click(picker)).text).toContain("expired");
    expect((await click(picker, me, "bad")).text).toContain("unavailable");
    const page = await choose(old, topics.touch.name);
    const request = press(page.id("Set my focus"));
    const data = await guide();
    const card = data?.cards.find((c) => c.source === "team");
    expect.assert(card && data?.version);
    await db((_, storage) => {
      coachingPanel(storage, actor(), {
        action: "focus",
        id: card.id,
        version: data.version,
        requestId: crypto.randomUUID(),
      });
    });
    expect((await handle(request)).text).toContain("Focus changed");
    const saved = await open();
    const pending = saved.id("Clear my focus");
    const personalCard = await choose(saved, topics.touch.name);
    await db((sql) => {
      sql.exec("UPDATE hone_numbers SET disputed=1 WHERE person_id='t-a'");
    });
    for (const b of [pending, personalCard.id("Set my focus")])
      expect((await click(b)).text).toContain("Focus changed");
    expect((await guide())?.personal?.id).toBe(card.id);
    const update = await click(
      (await open(captain, true)).id("Set game focus"),
      captain,
    );
    await db((sql) => {
      sql.exec("UPDATE hone_clips SET expires=0");
    });
    expect((await click(update.id("Share with team"), captain)).text).toContain(
      "Focus changed",
    );
    expect((await guide())?.team).toBeUndefined();
  });

  it("keeps a missing upcoming game and a practice read-only for staff", async () => {
    const old = await open(captain, true);
    for (const sqlText of [
      "UPDATE games SET kind='practice' WHERE id='next'",
      "UPDATE games SET status='cancelled',kind='game' WHERE id='next'",
    ]) {
      await db((sql) => {
        sql.exec(sqlText);
      });
      const page = await open(captain, true);
      expect(page.has("Set game focus")).toBe(false);
      expect(page.has("Clear game focus")).toBe(false);
      expect(page.has("OnIce")).toBe(true);
      expect((await click(old.id("Set game focus"), captain)).text).toContain(
        "Focus changed",
      );
    }
  });

  it("withholds individual examples from the group menu and never defaults to a teammate's private feedback", async () => {
    const coaching = await click(`${group}-coaching`, captain);
    expect(coaching.text).toContain(topicLesson("support")?.check);
    expect(coaching.text).toContain("0 of 1");
    const card = await click(coaching.id("Game focus"), captain);
    expect(card.text).toContain("0:55");
    expect(card.text).not.toContain("0:45");
    const playerReport = await click(`${personal}-coaching`);
    expect((await click(playerReport.id("My focus"))).text).toContain(
      topics.touch.action,
    );
    await db((sql) => {
      sql.exec("DELETE FROM hone_reads WHERE jersey IS NULL");
    });
    const hub = await open(captain, true);
    expect(hub.text).toContain("No examples");
    expect(hub.has("Set game focus")).toBe(false);
    const implicit = await click(`${group}-coaching`, captain);
    expect(implicit.text).not.toMatch(
      /Wall receptions|Shots on target|Outlet support/,
    );
    const choice = implicit.options("Choose a report")[0];
    expect.assert(choice);
    const explicit = await click(
      implicit.id("Choose a report"),
      captain,
      choice.value,
    );
    expect(explicit.has("Practice a drill")).toBe(true);
    expect(explicit.has("Game focus")).toBe(false);
    expect(explicit.has("My focus")).toBe(false);
  });
});

describe("Focus examples", () => {
  it("opens the exact session and workout from a private decision without editing a plan", async () => {
    const choice = await choose(await open(), topics.touch.name);
    expect(choice.id("OnIce session")).toBe(`${personal}-session:f2-2s`);
    expect(choice.id("Workout")).toBe(`${personal}-away-show:pass-control`);
    const session = await click(choice.id("OnIce session"));
    const lesson = topicLesson("touch");
    const expected = lesson && lessonSession(lesson);
    expect.assert(expected);
    expect(session.text).toContain(expected.title);
    expect(session.options("View a drill").map((o) => o.value)).toEqual(
      expected.drills.map((i) => `${i}.2s`),
    );
    link(session, "Open in app", "sessions", "f2-2s");
    const drill = await click(session.id("View a drill"), me, "2.2s");
    link(drill, "Open it", "2", "2s");
    expect((await click(drill.id("Back"))).text).toBe(session.text);
    const workout = await click(choice.id("Workout"));
    expect(workout.text).toContain("Passing from a turn");
    expect(workout.has("Start")).toBe(true);
    const how = workout
      .options("More on this workout")
      .find((o) => o.value.startsWith("away-show:band-press_"));
    const move = await click(
      workout.id("More on this workout"),
      me,
      how?.value,
    );
    link(move, "Movement demo", "away", "band-press");
    expect(
      await db((sql) => sql.exec("SELECT 1 FROM hone_practice").toArray()),
    ).toEqual([]);
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0");
    });
    for (const id of [
      choice.id("OnIce session"),
      session.id("Use this plan"),
      choice.id("Workout"),
    ])
      expect((await click(id)).text).toContain("unavailable");
  });

  it("previews a replacement and keeps the existing plan until the session is confirmed once", async () => {
    const initial = await click(`${personal}-session:0`);
    await click(initial.id("Use this plan"));
    const plan = () => db((sql) => honeView(sql, actor()).practice);
    const before = await plan();
    expect(before.plan).toMatchObject({ people: 1, drills: [16, 21, 23] });
    const choice = await choose(await open(), topics.touch.name);
    const session = await click(choice.id("OnIce session"));
    const preview = await click(session.id("Use this plan"));
    expect(preview.text).toContain("Replace your plan?");
    const lesson = topicLesson("touch");
    const expected = lesson && lessonSession(lesson);
    expect.assert(expected);
    expect(preview.text).toContain(`**New:** ${expected.drills.length} drills`);
    expect(await plan()).toEqual(before);
    const back = await click(preview.id("Keep my plan"));
    expect(back.text).toBe(session.text);
    expect(await plan()).toEqual(before);
    const confirm = await click(back.id("Use this plan"));
    const request = press(confirm.id("Replace it"));
    const saved = await handle(request);
    expect(saved.has("Start")).toBe(true);
    await evictDurableObject(workshop());
    expect((await handle(request)).text).toBe(saved.text);
    expect(await plan()).toMatchObject({
      revision: before.revision + 1,
      plan: {
        people: 2,
        goalie: false,
        drills: expected.drills,
      },
    });
    expect((await click(preview.id("Replace it"))).text).toContain(
      "plan changed",
    );
  });

  it("refuses a withdrawn lesson at every replacement step without dropping the existing plan", async () => {
    const initial = await click(`${personal}-session:0`);
    await click(initial.id("Use this plan"));
    const plan = () => db((sql) => honeView(sql, actor()).practice);
    const before = await plan();
    const review = await click(`${personal}-report`);
    const choice = await click(review.id("My focus"));
    const session = await click(choice.id("OnIce session"));
    const preview = await click(session.id("Use this plan"));
    await db((sql) => {
      sql.exec("UPDATE hone_numbers SET disputed=1 WHERE person_id='t-a'");
    });
    await evictDurableObject(workshop());
    expect((await click(review.id("My focus"))).text).toContain("unavailable");
    for (const button of [
      choice.id("OnIce session"),
      session.id("Use this plan"),
      preview.id("Keep my plan"),
      preview.id("Replace it"),
    ])
      expect((await click(button)).text).toContain("Session unavailable");
    expect(
      (await click(session.id("View a drill"), me, "2.2s")).text,
    ).toContain("Session unavailable");
    expect(await plan()).toMatchObject({
      plan: before.plan,
      revision: before.revision,
    });
  });

  it("separates the solo rehearsal from the assigned goalie decision in both apps", async () => {
    await db((sql) => {
      sql.exec("UPDATE hone_reads SET metric='scout2' WHERE metric='scout3'");
    });
    for (const [id, staff] of [
      [me, false],
      [captain, true],
    ] as const) {
      const card = await choose(
        await open(id, staff),
        topics.scout2.name,
        id,
        "Goalie",
      );
      expect(card.text).toContain(topicLesson("scout2", true)?.start?.cue);
      link(card, "Animated lesson", "48", "3g", staff);
      link(card, "Solo demo", "28", "1g", staff);
      if (staff) {
        expect(card.has("TrainAway")).toBe(false);
        expect(card.has("Movement demo")).toBe(false);
        expect(card.has("Workout")).toBe(false);
      } else link(card, "Movement demo", "away", "bird-dog", false);
      const session = await click(card.id("OnIce session"), id);
      expect(session.text).toContain("Find the puck through traffic");
      link(session, "Open in app", "sessions", "f48-3g", staff);
      link(
        await click(session.id("View a drill"), id, "48.3g"),
        "Open it",
        "48",
        "3g",
        staff,
      );
      if (!staff)
        expect((await click(card.id("Workout"), id)).text).toContain(
          "Steady eyes",
        );
      link(
        await click(card.id("Practice solo"), id),
        "Open it",
        "28",
        "1g",
        staff,
      );
      link(await click(card.id("OnIce"), id), "Open it", "48", "3g", staff);
    }
  });

  it("keeps a linked report and its exact lesson private when no individual observations remain", async () => {
    await db((sql) => {
      sql.exec("DELETE FROM hone_reads WHERE jersey=0");
      sql.exec(
        "INSERT INTO game_film(game_id,person_id,report) VALUES('past','t-a',?)",
        JSON.stringify({
          number: 0,
          role: "skater",
          seconds: 100,
          shifts: 2,
          longest: 51,
          goalsFor: 0,
          goalsAgainst: 1,
          partners: [],
          url: "",
          focus: "Private cue",
        }),
      );
    });
    const card = (await guide())?.cards.find((o) => o.source === "report");
    const fact = card?.samples[0]?.fact;
    expect.assert(card && fact);
    const report = await click(`${personal}-coaching`);
    const page = await click(report.id("My focus"));
    expect(page.text).toContain(fact);
    const review = await click(`${personal}-report`);
    const fromGame = await click(review.id("My focus"));
    expect(fromGame.text).toContain(fact);
    expect(fromGame.url("Open game").pathname).toMatch(/\/past$/);
    link(fromGame, "Animated lesson", "2", "2s");
    expect((await click(`${group}-report`, captain)).text).not.toContain(fact);
    expect(page.text).toContain(card.lesson.cue);
    expect(page.text).not.toMatch(/Reviewed|unclear/);
    link(page, "All examples", "focus", card.id);
    link(page, "Animated lesson", "2", "2s");
    for (const [id, staff] of [
      [peer, false],
      [captain, true],
    ] as const) {
      const other = await open(id, staff);
      expect(other.options().map((o) => o.value)).not.toContain(card.id);
      expect(other.text).not.toContain(fact);
      const stale = await click(other.id("Choose a focus"), id, card.id);
      expect(stale.text).toContain("unavailable");
      expect(stale.text).not.toContain(fact);
    }
    await db((sql) => {
      sql.exec(
        "DELETE FROM game_film WHERE game_id='past' AND person_id='t-a'",
      );
    });
    expect((await click(review.id("My focus"))).text).toContain("unavailable");
  });

  it("pages through all 104 film moments with distinct controls, never mistaking them for individual counts", async () => {
    await db((sql) => {
      sql.exec("DELETE FROM hone_reads");
      sql.exec(
        `UPDATE hone_jobs SET coverage='{"complete":false,"replay":{"parts":180,"mapped":true}}'`,
      );
      sql.exec(
        "UPDATE hone_studies SET status='ready',lessons=? WHERE source='game-job-past'",
        JSON.stringify({
          plays: [],
          highlights: Array.from({ length: 104 }, (_, i) => ({
            kind: "pass",
            at: i * 5 + 4,
            before: i * 5 + 3,
            after: i * 5 + 5,
          })),
        }),
      );
    });
    const data = await guide();
    expect(data?.cards).toHaveLength(104);
    const hub = await click(personal);
    expect((await click(hub.id("My focus"))).text).toContain("Completed pass");
    const first = await open();
    const saved = await click(first.id("Set my focus"));
    const seen: string[] = [];
    let page = saved;
    for (const size of [25, 25, 25, 25, 4]) {
      expect(page.options()).toHaveLength(size);
      const item = page.options().find((o) => o.default);
      expect.assert(item);
      link(page, "All examples", "focus", item.value);
      expect(item.description).toContain("Video moment");
      expect(page.text).not.toMatch(/Counted|Reviewed|unclear|My report/);
      seen.push(...page.options().map((o) => o.value));
      if (page.has("Next")) page = await click(page.id("Next"));
    }
    expect(seen).toEqual(data?.cards.map((o) => o.id));
    expect(page.has("Next")).toBe(false);
    expect((await click(page.id("Previous"))).options()[0]?.value).toBe(
      seen[75],
    );
    expect((await click(page.id("My focus"))).text).toBe(saved.text);
    const last = await click(page.id("Choose a focus"), me, seen[103]);
    expect(last.text).toContain("8:39");
    await db((sql) => {
      sql.exec("UPDATE hone_jobs SET active=0");
    });
    expect((await click(page.id("Previous"))).text).toContain("unavailable");
    expect((await click(last.id("Set my focus"))).text).toContain(
      "Focus changed",
    );
  });

  it("counts only matching OnIce and TrainAway completions on the owner's personal view", async () => {
    const page = await choose(await open(), topics.touch.name);
    await click(page.id("Set my focus"));
    vi.setSystemTime(start + 90000);
    await db((sql) => {
      const at = start / 1000 + 30;
      const log = [2, 1].map((people, i) => ({
        id: String(i),
        at,
        drills: [2],
        people,
        goalie: false,
        minutes: 5,
      }));
      const strength = {
        saved: [],
        log: [
          { id: "current", at, key: "band-press" },
          { id: "previous", at: at - 50, key: "band-press" },
        ],
      };
      sql.exec(
        "INSERT INTO hone_practice(team_id,owner,staff,revision,data) VALUES('t',?,0,1,?)",
        me,
        JSON.stringify({ favorites: [], plan: null, log, strength }),
      );
    });
    expect((await open()).text).toContain(
      "1 OnIce session · 1 TrainAway workout",
    );
    for (const other of [await open(peer), await open(captain, true)])
      expect(other.text).not.toMatch(/OnIce session|TrainAway workout/);
  });
});

describe("The clip screen", () => {
  const screen = () => click(`${personal}-review`);
  const stills = () =>
    db((sql) => {
      sql.exec(
        "UPDATE hone_clips SET stills=json_array(json_array(at,'l',0,10)) WHERE job='job-past'",
      );
    });
  const laterGame = () =>
    db((sql) => {
      seedGame(sql, "t", "early", 3, {});
      record(sql, "early");
      sql.exec(
        "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES('job-early',0,'t-a',0)",
      );
      read(sql, "early", 7, "touch", 1, 0);
    });
  const clipIds = async () =>
    (await screen()).options("Choose a clip").map((o) => o.value);

  it("offers no clip select for a game with one clip", async () => {
    await db((sql) => {
      sql.exec("DELETE FROM hone_reads WHERE clip!='internal-past-5'");
    });
    const page = await screen();
    expect(page.text).toContain("### Your first touch got away from you");
    expect(page.has("Choose a clip")).toBe(false);
  });

  it("numbers three clips in the order played and opens the one chosen", async () => {
    const page = await screen();
    const clips = page.options("Choose a clip");
    expect(clips.map((o) => o.label)).toEqual([
      expect.stringMatching(/^1 of 3: your first touch/),
      expect.stringMatching(/^2 of 3: your first touch/),
      expect.stringMatching(
        /^3 of 3: you (got open|were covered) for the first pass$/,
      ),
    ]);
    const third = await click(page.id("Choose a clip"), me, clips[2]?.value);
    const said = clips[2]?.label.replace("3 of 3: y", "Y");
    expect(third.text).toContain(`### ${said}`);
    expect(third.options("Choose a clip").find((o) => o.default)?.value).toBe(
      clips[2]?.value,
    );
  });

  it("offers no game select while there is one game", async () => {
    expect((await screen()).has("Choose a game")).toBe(false);
  });

  it("names each game by its day, with a comma, and its opponent", async () => {
    await laterGame();
    const games = (await screen()).options("Choose a game");
    expect(games).toHaveLength(2);
    for (const game of games)
      expect(game.label).toMatch(/^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d+.* vs .+/);
  });

  it("keeps its headline and shows no picture for a clip without a still", async () => {
    const page = await screen();
    const reply = JSON.stringify(
      await shown(await workshop().handle(press(`${personal}-review`))),
    );
    expect(reply).toContain("### ");
    expect(reply).not.toContain("attachment://");
  });

  it("asks before taking the film from a player who presses Not me", async () => {
    const page = await screen();
    const ask = await click(page.id("That's not me"));
    expect(ask.text).toContain("Remove this review from you?");
    expect((await click(ask.id("Remove it"))).text).toContain(
      "Removed from your reviews",
    );
  });

  it("goes back to the Hone+ home with Back", async () => {
    const home = await click(personal);
    const back = await click((await screen()).id("Back"));
    expect(back.text).toBe(home.text);
  });

  it("goes on to the next game with Next", async () => {
    expect((await screen()).id("Next")).toBe("tm:me:-:next");
    expect((await click((await screen()).id("Next"))).text).not.toContain(
      "expired",
    );
  });

  it("says nothing of a clip to a member without Hone+", async () => {
    const page = await screen();
    const [first] = await clipIds();
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0");
    });
    const gone = await click(page.id("Choose a clip"), me, first);
    expect(gone.text).toContain("unavailable");
    expect(gone.text).not.toContain(topics.touch.name);
  });

  it("refuses another player's clip id in the clip select", async () => {
    const menu = (await screen()).id("Choose a clip");
    const theirs = await click(menu, me, keyOf("internal-past-35"));
    expect(theirs.text).toContain("Review unavailable");
    expect(theirs.text).not.toContain(topics.finish.name);
  });

  it("refuses a teammate who presses the player's own clip", async () => {
    const menu = (await screen()).id("Choose a clip");
    const [first] = await clipIds();
    const taken = await click(menu, peer, first);
    expect(taken.text).toContain("unavailable");
    expect(taken.text).not.toContain(topics.touch.name);
  });

  it.each([
    ["train-position=skater"],
    ["train-session"],
    ["train-skills"],
    ["train-goalies"],
    ["train-away:skater"],
    ["train-develop:skater"],
    ["train-focus"],
    ["train-coaching"],
    ["train-coaching:g"],
    ["train-away-resume"],
    ["train-library"],
    ["train-saved"],
    ["train-net-games"],
    ["train-plan"],
    ["train-usage"],
    ["train-shared"],
    ["train-log"],
    ["train-scrimmages"],
    ["train-ice"],
    ["train-prep"],
    ["train-review"],
    ["train-review:overall"],
    ["train-review:skater"],
    ["train-another"],
    ["train"],
    ["group"],
  ])("still answers %s from an old message", async (old) => {
    const [action, value] = old.split("=");
    const reply = await click(`tm:me:t:${action}`, me, value);
    expect(reply.text).not.toContain("This control expired");
  });

  // Their stamp names a day and a drill, so a late press is told so.
  it.each(["add", "remove"])(
    "answers a late press of the old %s button",
    async (action) => {
      const reply = await click(`${personal}-${action}:0_2.2s_h`);
      expect(reply.text).toContain("expired");
    },
  );

  it.each([
    ["tm:me:-:link"],
    ["calendar:find"],
    ["tm:me:-:train=t"],
    ["tm:me:-:next"],
    ["tm:me:-:calendar"],
    ["tm:me:-:all"],
  ])("still answers %s from an old message", async (old) => {
    const reply: object = await shown(await workshop().handle(press(old)));
    expect(JSON.stringify(reply)).not.toContain("This control expired");
  });
});
