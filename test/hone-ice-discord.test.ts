import { env, evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ICE_JERSEY, KIND_NAMES } from "../src/copy";
import { clock, dayAndTime } from "../src/core/game-clock";
import { COMPONENTS_V2, messageSize } from "../src/discord-layout";
import { publicUrl } from "../src/hosts";
import { CANONICAL_ORIGIN } from "../src/origin";
import type { Interaction, Message } from "../src/protocol";
import { sessionKey } from "../src/stick-puck/types";
import {
  likelyRinkFilmMinutes,
  rinkFilmMinutes,
} from "../src/team/coaching/budget-pricing";
import type { IcePreview } from "../src/team/coaching/ice-api";
import { reservedWake } from "../src/team/coaching/jobs";
import { parseTeamId } from "../src/team/discord";
import {
  guildId,
  interaction,
  nextId,
  shown,
  userId,
  workshop,
} from "./helpers";
import { iceNow, icePolicy, iceSchedule } from "./hone-ice-fixture";
import { partsOf } from "./message-aggregate";
import { messageViolations } from "./message-rules";
import { outbound } from "./setup";

const team = "00000000-0000-4000-8000-000000000001";
const train = `tm:me:${team}:train`,
  group = `tm:me:${team}:group`;
const role = "100000000000000038";
const captainRoleId = "100000000000000039";
const alternateRoleId = "100000000000000040";
const member = (id = userId, roles = [role], permissions = "0") => ({
  user: { id, username: "Skater" },
  roles,
  permissions,
});
const me = member();
const peer = member("100000000000000005");
const captain = member(userId, [role, captainRoleId]);
const alternate = member(userId, [role, alternateRoleId]);
const db = <T>(fn: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, { storage }) => fn(storage.sql));
const configure = (enabled = true) =>
  runInDurableObject(workshop(), (instance) => {
    Object.assign(instance, {
      env: { ...env, ...(enabled ? icePolicy(guildId, team) : {}) },
    });
  });

beforeEach(async () => {
  vi.setSystemTime(iceNow * 1000);
  await workshop().bootstrap(guildId);
  await configure();
  await runInDurableObject(workshop(), (_, { storage }) => {
    const { sql, kv } = storage;
    kv.put("settings", {
      ...kv.get<Record<string, unknown>>("settings"),
      captainRoleId,
      alternateRoleId,
    });
    sql.exec("INSERT INTO teams(id,name) VALUES(?,'Blue Team')", team);
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES(?,1,1)",
      team,
    );
    sql.exec(
      "INSERT INTO team_roles(team_id,role_id,confirmed_by,confirmed_at) VALUES(?,?,'test',0)",
      team,
      role,
    );
    for (const [index, actor] of [me, peer].entries()) {
      sql.exec(
        "INSERT INTO people(id,name) VALUES(?,?)",
        `p${index}`,
        `Player ${index + 1}`,
      );
      sql.exec(
        "INSERT INTO profiles(discord_id,person_id,roles) VALUES(?,?,?)",
        actor.user.id,
        `p${index}`,
        JSON.stringify(actor.roles),
      );
    }
    iceSchedule({ storage }, (sessions) => {
      const drop = sessions.find((s) => s.kind === "drop-in");
      if (!drop) throw Error("Missing drop-in");
      sql.exec(
        "INSERT INTO sp_going(pack_id,week_start,rink_id,session_key,user_id,joined_at) VALUES('seattle','2026-12-14','kraken',?,?,?)",
        sessionKey(drop),
        userId,
        iceNow - 20000,
      );
      return sessions;
    });
  });
});
afterEach(() => expect(outbound).not.toHaveBeenCalled());

type Option = {
  label: string;
  value: string;
  description?: string;
  default?: boolean;
};
type Control = {
  label?: string;
  placeholder?: string;
  custom_id?: string;
  options?: Option[];
  url?: string;
};
function view(reply: object) {
  const { type, data } = reply as { type: number; data: Message };
  expect([4, 7]).toContain(type);
  expect(messageViolations(data)).toEqual([]);
  const { lines, controls } = partsOf(data);
  const items = controls as Control[];
  const has = (name: string) =>
    items.some((n) => n.label === name || n.placeholder === name);
  const get = (name: string) => {
    const found = items.find((n) => n.label === name || n.placeholder === name);
    if (!found)
      throw Error(`Missing ${name} in ${JSON.stringify({ lines, items })}`);
    return found;
  };
  expect(data.flags).toBe(COMPONENTS_V2 | 64 | (has("Watch replay") ? 4 : 0));
  expect(data.allowed_mentions).toEqual({ parse: [] });
  expect(messageSize(data).components).toBeLessThanOrEqual(40);
  expect(messageSize(data).text).toBeLessThanOrEqual(4000);
  expect(JSON.stringify(data)).not.toMatch(
    /\$\d|micros|budget|confirmation|person_id|\.mp4|\/api\/|synthetic-recording/i,
  );
  const ids = items.flatMap((n) => (n.custom_id ? [n.custom_id] : []));
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of ids) {
    expect(id.length).toBeLessThanOrEqual(100);
    if (id.startsWith("tm:")) expect(parseTeamId(id), id).not.toBeNull();
  }
  for (const c of data.components ?? [])
    if (c.type === 17)
      for (const r of c.components)
        if (r.type === 1) expect(r.components.length).toBeLessThanOrEqual(5);
  for (const { options } of items) {
    if (!options) continue;
    expect(options.length).toBeGreaterThan(0);
    expect(options.length).toBeLessThanOrEqual(25);
    expect(new Set(options.map((o) => o.value)).size).toBe(options.length);
    for (const o of options) {
      expect(o.label.length).toBeLessThanOrEqual(100);
      expect(o.description?.length ?? 0).toBeLessThanOrEqual(100);
      expect(o.value.length).toBeLessThanOrEqual(100);
    }
  }
  return {
    type,
    text: lines.join("\n"),
    data,
    has,
    control: get,
    id: (name: string) => String(get(name).custom_id),
    options: (name: string) => get(name).options ?? [],
    url: (name: string) => new URL(String(get(name).url)),
  };
}
type Page = ReturnType<typeof view>;
function press(custom_id: string, actor = me, value?: string, flags = 64) {
  return interaction({
    type: 3,
    member: actor,
    message: { id: nextId(), flags },
    data: { custom_id, values: value === undefined ? undefined : [value] },
  });
}
const handle = async (i: Interaction) =>
  view(await shown(await workshop().handle(i)));
const click = (id: string, actor = me, value?: string, flags = 64) =>
  handle(press(id, actor, value, flags));
function pick(page: Page, menu: string, name: string, actor = me) {
  const option = page.options(menu).find((o) => o.label.startsWith(name));
  if (!option)
    throw Error(`No ${name} in ${JSON.stringify(page.options(menu))}`);
  return click(page.id(menu), actor, option.value);
}
function link(
  page: Page,
  label: string,
  staff: boolean,
  params: Record<string, string>,
) {
  const url = page.url(label);
  expect(url.origin + url.pathname).toBe(
    publicUrl(
      staff ? "/apps/gameday/team/hone" : "/apps/player/hone",
      CANONICAL_ORIGIN,
    ),
  );
  expect(Object.fromEntries(url.searchParams)).toEqual({
    guild: guildId,
    sig: expect.any(String),
    team,
    ...params,
  });
}
/** Opens a level of "More from Hone+", for a page that has it. */
const under = async (page: Page, what: string, actor = me) =>
  page.has("More from Hone+") &&
  page.options("More from Hone+").some((o) => o.label.startsWith(what))
    ? pick(page, "More from Hone+", what, actor)
    : page;
const more = (page: Page) =>
  page.has("Drills and my plan") ? "Drills and my plan" : "More training";
const list = async (actor = me, scope = train) => {
  const home = await under(await click(scope, actor), "Open ice and", actor);
  // With no ice coming, a goalie's home keeps it under "More".
  return home.has("More training")
    ? pick(home, "More training", "Open ice", actor)
    : click(home.id("Open ice"), actor);
};
const session = async (
  actor = me,
  scope = train,
  kind: string = KIND_NAMES["stick-puck"],
) => pick(await list(actor, scope), "Choose a session", kind, actor);
const noHold = () =>
  db((sql) => {
    expect(sql.exec("SELECT id FROM hone_jobs").toArray()).toEqual([]);
    expect(sql.exec("SELECT job_id FROM hone_budget_jobs").toArray()).toEqual(
      [],
    );
  });

it("keeps Going private and optional across both recent session kinds and both app links", async () => {
  const initial = await click(`${train}-ice`, me, undefined, 0);
  expect(initial.type).toBe(4);
  const options = initial.options("Choose a session");
  expect(options).toHaveLength(2);
  expect(options.map((o) => o.label)).toEqual([
    expect.stringContaining("Stick and Puck"),
    expect.stringContaining("Drop-in"),
  ]);
  for (const o of options) {
    expect(o.label).toContain("Sun Dec 20");
    expect(o.description).toContain("Kraken Community Iceplex");
    expect(o.description).toContain("Rink 2");
  }
  expect(options[0]?.description).not.toContain("Going");
  expect(options[1]?.description).toContain("Going");
  const theirs = await list(peer);
  expect(
    theirs
      .options("Choose a session")
      .some((o) => o.description?.includes("Going")),
  ).toBe(false);
  for (const [actor, staff] of [
    [peer, false],
    [captain, true],
    [alternate, true],
  ] as const) {
    const page = await session(
      actor,
      staff ? group : train,
      KIND_NAMES["drop-in"],
    );
    expect(page.type).toBe(7);
    expect(page.text).toContain(
      `${dayAndTime(iceNow - 16200, iceNow, undefined, "context")} to ${clock(iceNow - 15000, undefined, "context")}`,
    );
    expect(page.text.includes("Going")).toBe(staff);
    expect(page.has("Review request")).toBe(true);
    link(page, "Open session", staff, {
      section: "ice",
      detail: options[1]?.value ?? "",
    });
    expect(page.has("Watch replay")).toBe(false);
    expect(page.has("Request review")).toBe(false);
  }
  await noHold();
});

it("opens a goalie clip only after choosing a finished game or practice", async () => {
  const id = "00000000-0000-4000-8000-000000000101";
  await db((sql) => {
    sql.exec(
      "INSERT INTO player_kinds VALUES('p0',?,'goalie','ca','test',1)",
      team,
    );
    sql.exec(
      `INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,kind,source,status,created_at,updated_at)
      VALUES(?,?,?,?,'America/Los_Angeles','2026-12-20','10:00','Wolves','game','manual','final',1,1)`,
      id,
      team,
      iceNow - 7200,
      iceNow - 3600,
    );
  });
  const choose = "Choose a game or practice";
  const dates = "Games and practices";
  // A goalie finds the same page in their own drills list.
  const camera = "Net camera";
  const offers = async (page: Page, actor = me) => {
    const listed = await under(page, "Drills and", actor);
    return (
      page.has(dates) ||
      (listed.has(more(listed)) &&
        listed.options(more(listed)).some((o) => o.label === camera))
    );
  };
  const drills = async (actor = me, scope = train) =>
    under(await click(scope, actor), "Drills and", actor);
  const open = async () => {
    const page = await drills();
    return pick(page, more(page), camera);
  };
  for (const [actor, staff] of [
    [me, false],
    [captain, true],
    [alternate, true],
  ] as const) {
    const home = await click(staff ? group : train, actor);
    expect(home.has("Upload goalie clip")).toBe(false);
    const menu = staff
      ? await click(home.id(dates), actor)
      : await (async () => {
          const page = await under(home, "Drills and", actor);
          return pick(page, more(page), camera, actor);
        })();
    expect(menu.has("Upload goalie clip")).toBe(false);
    const panel = await pick(menu, choose, "Wolves", actor);
    link(panel, "Upload goalie clip", staff, { section: "camera", game: id });
    expect(panel.text).toContain(
      dayAndTime(iceNow - 7200, iceNow, undefined, "context"),
    );
  }
  expect(await offers(await click(train, peer), peer)).toBe(false);
  const menu = await open();
  await db((sql) =>
    sql.exec("UPDATE games SET kind='practice',opponent='' WHERE id=?", id),
  );
  expect((await pick(menu, choose, "Wolves")).has("Upload goalie clip")).toBe(
    false,
  );
  const fresh = await open();
  link(await pick(fresh, choose, "Practice"), "Upload goalie clip", false, {
    section: "camera",
    game: id,
  });
  await db((sql) =>
    sql.exec("UPDATE games SET status='cancelled' WHERE id=?", id),
  );
  expect(
    (await pick(fresh, choose, "Practice")).has("Upload goalie clip"),
  ).toBe(false);
  expect(await offers(await click(train))).toBe(false);
  await noHold();
});

it("offers a goalie clip on a particular listing to the goalie and C/As only", async () => {
  await db((sql) =>
    sql.exec(
      "INSERT INTO player_kinds VALUES('p0',?,'goalie','ca','test',1)",
      team,
    ),
  );
  for (const [actor, staff] of [
    [me, false],
    [alternate, true],
    [captain, true],
  ] as const) {
    const scope = staff ? group : train;
    const menu = await list(actor, scope);
    expect(menu.has("Upload goalie clip")).toBe(false);
    for (const kind of ["drop-in", "stick-puck"] as const) {
      const label = KIND_NAMES[kind];
      const panel = await session(actor, scope, label);
      link(panel, "Upload goalie clip", staff, {
        section: "camera",
        detail:
          menu
            .options("Choose a session")
            .find((o) => o.label.startsWith(label))?.value ?? "",
      });
    }
  }
  expect((await session(peer, train)).has("Upload goalie clip")).toBe(false);
  await noHold();
});

const ask = async (actor = me, scope = train) =>
  click((await session(actor, scope)).id("Review request"), actor);

it.each([
  { actor: me, scope: train, kind: KIND_NAMES["stick-puck"], own: true },
  { actor: alternate, scope: group, kind: KIND_NAMES["drop-in"], own: false },
])(
  "reserves $kind once after consent and eviction",
  async ({ actor, scope, kind, own }) => {
    const minutes = likelyRinkFilmMinutes + 1;
    await length(minutes);
    const selected = await session(actor, scope, kind);
    const sessionId = selected.url("Open session").searchParams.get("detail");
    const preview = press(selected.id("Review request"), actor);
    const first = await handle(preview);
    expect(first.text).toContain(
      "whole team can watch the recording and see the shared review",
    );
    expect(first.text).toContain("Captains and Alternates");
    expect(first.text).toContain(`${minutes} min of video`);
    expect(first.text).toContain("Film this long may not finish.");
    expect(first.text).toContain(
      own ? "6 credits · Your credits" : "15 credits",
    );
    expect(first.has("Credits from")).toBe(!own);
    const order = await db((sql) => {
      const row = sql
        .exec<{ result: string }>(
          "SELECT result FROM gameday_ops WHERE id LIKE '%ice-preview%'",
        )
        .one();
      return (JSON.parse(row.result) as { request: IcePreview }).request;
    });
    expect(first.text).toContain(`Up to ${order.clips} clips`);
    expect(order.sessionId).toBe(sessionId);
    expect(JSON.stringify(first.data)).not.toContain(order.confirmation);
    const accept = first.id("Request review");
    expect((await handle(preview)).id("Request review")).toBe(accept);
    await noHold();
    await evictDurableObject(workshop());
    await configure();
    const confirm = press(accept, actor);
    const replies = await Promise.all([handle(confirm), handle(confirm)]);
    for (const page of replies) {
      expect(page.text).toContain("Starting");
      expect(page.has("Request review")).toBe(false);
      expect(page.has("Review request")).toBe(false);
    }
    await db((sql) => {
      expect(
        sql
          .exec(
            "SELECT id,owner,state,json_extract(request,'$.sessionId') sessionId FROM hone_jobs",
          )
          .toArray(),
      ).toEqual([
        { id: order.id, owner: actor.user.id, state: "reserved", sessionId },
      ]);
      expect(sql.exec("SELECT job_id FROM hone_budget_jobs").toArray()).toEqual(
        [{ job_id: order.id }],
      );
      expect(
        sql
          .exec("SELECT account,amount,feature,state FROM credit_entries")
          .toArray(),
      ).toEqual([
        {
          account: own ? actor.user.id : "",
          amount: own ? 6 : 15,
          feature: own ? "stickPuck" : "dropIn",
          state: "reserved",
        },
      ]);
      expect(reservedWake(sql)).toEqual([(iceNow + 60) * 1000]);
    });
    expect((await click(accept, actor)).text).toContain("expired");
    expect((await session(peer, train, kind)).text).toContain("Starting");
  },
);

it("lets a Captain or Alternate choose whose credits pay and names them after", async () => {
  const first = await ask(captain, group);
  const choices = first.options("Credits from");
  expect(choices).toMatchObject([
    { label: "Team credits", default: true },
    { label: "Your credits", default: false },
  ]);
  for (const o of choices) expect(o.description).toMatch(/^\d+ (left|short)$/);
  const own = await click(first.id("Credits from"), captain, "player");
  expect(own.options("Credits from")).toMatchObject([
    { default: false },
    { default: true },
  ]);
  expect((await click(first.id("Request review"), captain)).text).toContain(
    "expired",
  );
  const done = await click(own.id("Request review"), captain);
  expect(done.text).toContain("Your credits");
  await db((sql) =>
    expect(
      sql.exec("SELECT account,state FROM credit_entries").toArray(),
    ).toEqual([{ account: userId, state: "reserved" }]),
  );
  // Someone else's own credits are never named.
  const other = member(peer.user.id, [role, alternateRoleId]);
  const seen = await session(other, group, KIND_NAMES["stick-puck"]);
  expect(seen.text).toContain("Starting");
  expect(seen.text).not.toContain("credits");
});

it("holds back the request while the chosen credits are short", async () => {
  await db((sql) =>
    sql.exec(
      "INSERT INTO credit_entries(reference,team_id,account,amount,included,feature,state,month,created_at,settled_at) VALUES('spent',?,?,100000,100000,'dropIn','used','2026-12',?,?)",
      team,
      userId,
      iceNow,
      iceNow,
    ),
  );
  const first = await ask(captain, group);
  const own = await click(first.id("Credits from"), captain, "player");
  expect(own.options("Credits from")[1]?.description).toMatch(/ short$/);
  const buttons = (page: Page) =>
    partsOf(page.data).controls as { label?: string; disabled?: boolean }[];
  const request = (page: Page) =>
    buttons(page).find((b) => b.label === "Request review");
  expect(request(own)?.disabled).toBe(true);
  const back = await click(own.id("Credits from"), captain, "team");
  expect(back.options("Credits from")[0]?.description).toMatch(/ left$/);
  expect(request(back)?.disabled).toBeFalsy();
  await noHold();
});

it("retires an old confirmation on replacement, cancellation and expiry", async () => {
  const first = await ask();
  const second = await ask();
  expect((await click(first.id("Request review"))).text).toContain("expired");
  expect((await click(first.id("Cancel"))).text).toContain("expired");
  const back = await click(second.id("Cancel"));
  expect(back.has("Review request")).toBe(true);
  expect((await click(second.id("Request review"))).text).toContain("expired");
  const last = await click(back.id("Review request"));
  vi.setSystemTime((iceNow + 900) * 1000);
  const expired = await click(last.id("Request review"));
  expect(expired.type).toBe(7);
  expect(expired.text).toContain("expired");
  expect(expired.has("Request review")).toBe(false);
  await noHold();
});

it("denies another account, another surface, public mutations, relinking and changed times", async () => {
  const confirm = (await ask(captain, group)).id("Request review");
  const another = member(peer.user.id, [role, captainRoleId]);
  expect((await click(confirm, another)).text).toContain("expired");
  expect((await click(confirm.replace(group, train), captain)).text).toContain(
    "expired",
  );
  expect((await click(confirm, captain, undefined, 0)).type).toBe(4);
  expect((await click(confirm, captain, "extra")).has("Request review")).toBe(
    false,
  );
  await db((sql) => {
    sql.exec("INSERT INTO people(id,name) VALUES('p2','New skater')");
    sql.exec("UPDATE profiles SET person_id='p2' WHERE discord_id=?", userId);
  });
  expect((await click(confirm, captain)).text).toContain("expired");
  await runInDurableObject(workshop(), (_, { storage }) => {
    storage.sql.exec(
      "UPDATE profiles SET person_id='p0' WHERE discord_id=?",
      userId,
    );
    iceSchedule({ storage }, (items) =>
      items.map((s) => ({ ...s, startsAt: s.startsAt + 60 })),
    );
    // spSnapshot reuses the parsed schedule until the version changes.
    storage.sql.exec(
      "UPDATE sp_weeks SET version='revised',snapshot=json_set(snapshot,'$.version','revised')",
    );
  });
  expect((await click(confirm, captain)).text).toContain("Session changed");
  await noHold();
});

it("refreshes team, role, grant and policy checks before revealing or confirming film", async () => {
  const confirm = (await ask(captain, group)).id("Request review");
  for (const actor of [me, member(userId, [role], "8"), member(userId, [])]) {
    const denied = await click(confirm, actor);
    expect(denied.type).toBe(7);
    expect(denied.text).toContain("Training unavailable");
    expect(denied.has("Open ice")).toBe(false);
  }
  await configure(false);
  expect((await session()).has("Review request")).toBe(false);
  expect((await click(confirm, captain)).has("Request review")).toBe(false);
  await configure();
  await db((sql) => {
    sql.exec("UPDATE team_hone SET plus_granted=0");
  });
  expect((await click(train)).has("Open ice")).toBe(false);
  const off = await click(confirm, captain);
  expect(off.text).toContain("Open ice is unavailable");
  expect(off.has("Open ice")).toBe(false);
  await db((sql) => {
    sql.exec("UPDATE team_hone SET plus_granted=1");
    sql.exec("INSERT INTO server_hone(id,enabled) VALUES(1,0)");
  });
  expect((await click(`${train}-ice`)).has("Choose a session")).toBe(false);
  await noHold();
});

it("refuses a superseded confirmation after a newer Stride preview", async () => {
  const selected = await session();
  const old = await click(selected.id("Review request"));
  const fresh = await workshop().honeIce(
    { id: userId, name: "Skater", roles: [role], permissions: "0" },
    "player",
    team,
    {
      action: "preview",
      id: crypto.randomUUID(),
      sessionId: selected.url("Open session").searchParams.get("detail"),
    },
  );
  expect(fresh).toMatchObject({ result: { confirmation: expect.any(String) } });
  const stale = await click(old.id("Request review"));
  expect(stale.type).toBe(7);
  expect(stale.text).toContain("changed");
  expect(stale.has("Request review")).toBe(false);
  await noHold();
});

it("pages the whole listing, rejects multi-select and offers refresh when no sessions remain", async () => {
  await runInDurableObject(workshop(), (_, { storage }) => {
    iceSchedule({ storage }, ([sample]) => {
      if (!sample) throw Error("Missing session");
      return Array.from({ length: 52 }, (_, i) => ({
        ...sample,
        ref: String(i),
        startsAt: iceNow - (i + 1) * 3600,
        endsAt: iceNow - i * 3600 - 60,
      }));
    });
  });
  const first = await list();
  const second = await click(first.id("Older sessions"));
  const last = await click(second.id("Older sessions"));
  const choices = [first, second, last].map((p) =>
    p.options("Choose a session"),
  );
  expect(choices.map((o) => o.length)).toEqual([25, 25, 2]);
  expect(new Set(choices.flat().map((o) => o.value)).size).toBe(52);
  expect(
    (await click(last.id("Newer sessions"))).options("Choose a session"),
  ).toEqual(choices[1]);
  const bad = press(first.id("Choose a session"));
  if (bad.data)
    bad.data.values = choices
      .flat()
      .slice(0, 2)
      .map((o) => o.value);
  expect((await handle(bad)).has("Open session")).toBe(false);
  await db((sql) => {
    sql.exec("DELETE FROM sp_weeks");
  });
  const empty = await click(first.id("Refresh"));
  expect(empty.text).toContain("No recent sessions");
  expect(empty.has("Refresh")).toBe(true);
  expect(empty.has("Choose a session")).toBe(false);
  await noHold();
});

it("says when a session waits and when only some of its plays were reviewed", async () => {
  await recorded();
  const page = async (change: string) => {
    await db((sql) => {
      sql.exec(`UPDATE hone_jobs SET ${change}`);
    });
    return session();
  };
  expect(
    (await page("coverage=json_set(coverage,'$.offered',5)")).text,
  ).toContain("Partly reviewed");
  expect(
    (
      await page(
        "state='running',coverage=NULL,request=json_set(request,'$.waiting',1)",
      )
    ).text,
  ).toContain("Waiting");
});

const length = (minutes: number) =>
  runInDurableObject(workshop(), (_, { storage }) => {
    iceSchedule({ storage }, (items) =>
      items.map((s) => ({ ...s, startsAt: s.endsAt - minutes * 60 })),
    );
    storage.sql.exec(
      "UPDATE sp_weeks SET version='long',snapshot=json_set(snapshot,'$.version','long')",
    );
  });

it("says nothing about the length of film that probably finishes", async () => {
  await length(likelyRinkFilmMinutes);
  const page = await ask();
  expect(page.text).toContain(`${likelyRinkFilmMinutes} min of video`);
  expect(page.text).not.toContain("may not finish");
});

it("gives the limit and a disabled request for a session that is too long", async () => {
  const label = "Review request";
  expect((await session()).control(label)).not.toMatchObject({
    disabled: true,
  });
  await length(rinkFilmMinutes + 1);
  const page = await session();
  expect(page.text).toContain(
    `The limit is ${rinkFilmMinutes} minutes. Choose a shorter session.`,
  );
  expect(page.control(label)).toMatchObject({ disabled: true });
  await noHold();
});

// Publish synthetic metadata on the actual request. Never dispatch a runner,
// fetch a recording or rely on another player's account as the requester.
async function recorded(kind: string = KIND_NAMES["stick-puck"]) {
  const preview = await click(
    (await session(me, train, kind)).id("Review request"),
  );
  const response = await click(preview.id("Request review"));
  expect(response.text).toContain("Starting");
  const prints = [
    { number: 0, color: 4, at: 0 },
    { number: 0, color: 9, at: 37.625 },
    { number: 7, color: 9, at: 42, more: [392.25, 721.5], automatic: true },
    ...Array.from({ length: 25 }, (_, i) => ({
      number: i + 8,
      color: 14,
      at: 50 + i,
    })),
  ].map((p) => ({ ...p, goalie: false }));
  return db((sql) => {
    const { id } = sql.exec<{ id: string }>("SELECT id FROM hone_jobs").one();
    sql.exec(
      `UPDATE hone_jobs SET state='complete',active=1,
      request=json_set(request,'$.assignment.numbers',json(?)),coverage=? WHERE id=?`,
      JSON.stringify(prints),
      JSON.stringify({
        complete: false,
        seconds: 1200,
        sampledFrames: 15000,
        mode: "full",
        intervals: [{ start: 0, end: 1200 }],
        replay: { parts: 180, mapped: true },
        screening: { reviewed: 2, reviewedSeconds: 12.5 },
      }),
      id,
    );
    sql.exec(
      "INSERT INTO hone_numbers(job,person_id,number,color,goalie) VALUES(?,'p1',7,9,0)",
      id,
    );
    for (const [jersey, at] of [
      [900, 37.625],
      [907, 42],
    ] as const) {
      const key = `clip-${jersey}`;
      sql.exec(
        "INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires) VALUES(?,?,?,'rink',?,?,?,90,?)",
        key,
        id,
        key,
        at - 2,
        at + 3,
        at,
        iceNow + 86400,
      );
      sql.exec(
        "INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at) VALUES(?,'home','touch',1,0.99,?,?)",
        key,
        jersey,
        at,
      );
    }
    return `game-${id}`;
  });
}
const wearer = () =>
  db((sql) =>
    sql
      .exec(
        "SELECT person_id,number,color FROM hone_numbers ORDER BY person_id",
      )
      .toArray(),
  );
const print = (page: Page, label: string, actor = me) =>
  pick(page, "Choose a jersey", label, actor);

it("keeps a goalie's matched drop-in reachable with or without a personal read", async () => {
  const game = await recorded(KIND_NAMES["drop-in"]);
  await configure(false);
  await db((sql) => {
    sql.exec(
      "INSERT INTO player_kinds VALUES('p0',?,'goalie','ca','test',1)",
      team,
    );
    sql.exec(
      "INSERT INTO hone_numbers(job,person_id,number,color,goalie) SELECT id,'p0',0,9,0 FROM hone_jobs",
    );
  });
  const before = await wearer();
  const home = await click(train);
  expect(home.has("Reviews")).toBe(false);
  const reviews = () => pick(home, "More from Hone+", "Skater reviews");
  const clips = await reviews();
  const report = await pick(clips, "More", "Game notes");
  expect(report.text).toContain("Wall receptions");
  expect(report.text).not.toMatch(/Goalie|Player 2/);
  const choices = report.options("My open ice");
  expect(choices).toHaveLength(1);
  const entry = choices[0];
  expect.assert(entry);
  expect(entry.label).toContain("Drop-in");
  expect(entry.description).toContain("#0 · Blue");
  link(report, "Open session", false, { section: "ice", detail: entry.value });
  link(report, "Watch replay", false, {
    section: "replays",
    game,
    replay: "0",
    role: "skater",
  });
  const opened = await click(report.id("My open ice"), me, entry.value);
  expect(opened.text).toContain("Your jersey** · #0 · Blue");
  expect(opened.has("Review request")).toBe(false);
  const confirm = await click(report.id("Wrong player?"));
  await db((sql) => sql.exec("DELETE FROM hone_reads WHERE jersey=900"));
  expect((await click(confirm.id("Report mismatch"))).text).toContain(
    "Review unavailable",
  );
  const film = await reviews();
  expect(film.has("Wrong player?")).toBe(false);
  expect(film.options("My open ice")).toEqual(choices);
  expect(film.has("Choose a game")).toBe(false);
  expect(film.has("Practice a drill")).toBe(false);
  expect(film.text).not.toContain("Wall receptions");
  expect(await wearer()).toEqual(before);
  await db((sql) => sql.exec("DELETE FROM hone_numbers WHERE person_id='p0'"));
  expect((await reviews()).has("My open ice")).toBe(false);
  expect(
    (await click(report.id("My open ice"), me, entry.value)).text,
  ).not.toContain("Your jersey");
  await db((sql) => sql.exec("UPDATE team_hone SET plus_granted=0"));
  expect((await reviews()).has("Game replays")).toBe(false);
  expect(
    (await click(report.id("My open ice"), me, entry.value)).has(
      "Watch replay",
    ),
  ).toBe(false);
});

it("opens exact replay seconds with no Going requirement and binds both colors of #0 independently", async () => {
  const game = await recorded();
  await configure(false);
  for (const [actor, scope] of [
    [me, train],
    [captain, group],
  ] as const) {
    const entry = await session(actor, scope);
    expect(entry.text).toContain("2 observations");
    expect(entry.text).not.toMatch(/Personal coaching|Player 2/);
    expect(entry.has("Review request")).toBe(false);
    link(entry, "Watch replay", scope === group, {
      section: "replays",
      game,
      replay: "0",
    });
    const blue = await print(entry, "#0 · Blue", actor);
    link(blue, "Jump to jersey", scope === group, {
      section: "replays",
      game,
      replay: "37.625",
      perspective: "player",
      detail: "0.9",
    });
    link(blue, "Watch replay", scope === group, {
      section: "replays",
      game,
      replay: "0",
    });
    const red = await print(entry, "#0 · Red", actor);
    link(red, "Jump to jersey", scope === group, {
      section: "replays",
      game,
      replay: "0",
      perspective: "player",
      detail: "0.4",
    });
    expect(red.id("Match my jersey")).not.toBe(blue.id("Match my jersey"));
    const taken = await print(entry, "#7 · Blue", actor);
    link(taken, "Watch 6:32", scope === group, {
      section: "replays",
      game,
      replay: "392.25",
      perspective: "player",
      detail: "7.9",
    });
    expect(taken.has("Match my jersey")).toBe(false);
    expect(taken.has("Remove my match")).toBe(false);
    // Only a Captain or Alternate learns who has it.
    expect(taken.text.includes("Player 2")).toBe(scope === group);
    const next = await click(entry.id("More jerseys"), actor);
    expect(next.options("Choose a jersey")).toHaveLength(3);
    const later = await print(next, "#32 · Light blue", actor);
    link(later, "Jump to jersey", scope === group, {
      section: "replays",
      game,
      replay: "74",
      perspective: "player",
      detail: "32.14",
    });
    expect(
      (await click(later.id("Previous jerseys"), actor)).options(
        "Choose a jersey",
      ),
    ).toEqual(entry.options("Choose a jersey"));
  }
});

it.each([
  { actor: me, scope: train },
  { actor: alternate, scope: group },
])(
  "limits $scope matches to this wearer, jersey and edition through eviction",
  async ({ actor, scope }) => {
    await recorded();
    const initial = await session(actor, scope);
    const blue = await print(initial, "#0 · Blue", actor);
    const id = blue.id("Match my jersey");
    const other = await click(id, peer);
    expect(other.has("Remove my match")).toBe(false);
    const wrong =
      scope === train ? id.replace(train, group) : id.replace(group, train);
    expect((await click(wrong, captain)).text).toContain("Jerseys changed");
    expect((await click(id, actor, undefined, 0)).type).toBe(4);
    const teammate = { person_id: "p1", number: 7, color: 9 };
    expect(await wearer()).toEqual([teammate]);
    const match = press(id, actor);
    const [after, again] = await Promise.all([handle(match), handle(match)]);
    for (const result of [after, again]) {
      expect(result.text).toContain("Personal coaching** · 1 observation");
      expect(result.options("Choose a jersey")[0]?.label).toBe("#0 · Blue");
      expect(result.text).not.toContain("Player 2");
    }
    expect(await wearer()).toEqual([
      { person_id: "p0", number: 0, color: 9 },
      teammate,
    ]);
    const red = await print(after, "#0 · Red", actor);
    expect(red.has("Match my jersey")).toBe(false);
    expect(red.has("Remove my match")).toBe(false);
    expect(red.text).toContain("Remove your match");
    // Both players of the team have another one.
    expect(red.has("Worn by")).toBe(false);
    const owned = await print(after, "#0 · Blue", actor);
    expect(owned.has("Match my jersey")).toBe(false);
    const remove = press(owned.id("Remove my match"), actor);
    const result = await handle(remove);
    expect(result.text).not.toContain("Personal coaching");
    expect(await wearer()).toEqual([teammate]);
    await evictDurableObject(workshop());
    await configure();
    expect((await handle(match)).text).not.toContain("Personal coaching");
    expect((await click(id, actor)).text).toContain("Jerseys changed");
    const next = await print(result, "#0 · Red", actor);
    const fresh = await click(next.id("Match my jersey"), actor);
    expect(fresh.text).toContain("Personal coaching** · 0 observations");
    expect((await handle(remove)).text).toContain("Your jersey** · #0 · Red");
    expect((await click(owned.id("Remove my match"), actor)).text).toContain(
      "Jerseys changed",
    );
    expect(await wearer()).toEqual([
      { person_id: "p0", number: 0, color: 4 },
      teammate,
    ]);
  },
);

const skater = (id: string, name: string) =>
  db((sql) => {
    sql.exec("INSERT INTO people(id,name) VALUES(?,?)", id, name);
    sql.exec(
      "INSERT INTO team_players(team_id,person_id,added_by,added_at) VALUES(?,?,'test',1)",
      team,
      id,
    );
  });
const seven = { number: 7, color: 9 };

it.each([
  ["Captain", captain],
  ["Alternate", alternate],
])(
  "lets a %s say who wore a jersey, somebody else and nobody",
  async (_, actor) => {
    await recorded();
    await skater("p2", "Player 3");
    const entry = await session(actor, group);
    expect(entry.has("Worn by")).toBe(false);
    expect(
      entry.options("Choose a jersey").map((o) => o.description),
    ).toContain("0:42 · Player 2");
    const theirs = await print(entry, "#7 · Blue", actor);
    expect(theirs.text).toContain("#7 · Blue** · 0:42 · Player 2");
    expect(theirs.text).toContain(
      "Only the player, Captains and Alternates can see the coaching for this jersey.",
    );
    expect(theirs.text).not.toContain("Already matched");
    expect(
      theirs.options("Worn by").map((o) => [o.label, o.description]),
    ).toEqual([
      ["Nobody", undefined],
      ["Player 1", "You"],
      ["Player 2", undefined],
      ["Player 3", undefined],
    ]);

    const other = await pick(theirs, "Worn by", "Player 3", actor);
    expect(other.type).toBe(7);
    expect(other.text).toContain("#7 · Blue** · 0:42 · Player 3");
    expect(await wearer()).toEqual([{ person_id: "p2", ...seven }]);
    expect((await session(peer)).text).not.toContain("Personal coaching");

    const free = await pick(other, "Worn by", "Nobody", actor);
    expect(free.text).toContain("#7 · Blue** · 0:42");
    expect(free.text).not.toMatch(/Player [23]|Not confirmed/);
    expect(free.options("Worn by").map((o) => o.label)).not.toContain("Nobody");
    expect(await wearer()).toEqual([]);

    const own = await pick(free, "Worn by", "Player 1", actor);
    expect(own.text).toContain("Your jersey · #7 · Blue** · 0:42");
    expect(own.has("Remove my match")).toBe(true);
    expect(await wearer()).toEqual([{ person_id: "p0", ...seven }]);
  },
);

it("writes who wore a jersey once, also when Discord sends it twice or after a restart", async () => {
  await recorded();
  await skater("p2", "Player 3");
  const page = await print(await session(captain, group), "#7 · Blue", captain);
  const choose = press(page.id("Worn by"), captain, "p2");
  for (const answer of await Promise.all([handle(choose), handle(choose)]))
    expect(answer.text).not.toMatch(/Player 2|changed/);
  await click(
    (await print(await session(captain, group), "#7 · Blue", captain)).id(
      "Worn by",
    ),
    captain,
    "p1",
  );
  await evictDurableObject(workshop());
  await configure();
  expect((await handle(choose)).text).not.toContain("changed");
  expect(await wearer()).toEqual([{ person_id: "p1", ...seven }]);
  // The same choice from the old page is another press.
  expect((await click(page.id("Worn by"), captain, "p2")).text).toContain(
    "Jerseys changed",
  );
  expect(await wearer()).toEqual([{ person_id: "p1", ...seven }]);
});

it("offers and takes who wore a jersey from Captains and Alternates only", async () => {
  await recorded();
  await skater("p2", "Player 3");
  await db((sql) =>
    sql.exec("INSERT INTO people(id,name) VALUES('stranger','Stranger')"),
  );
  for (const actor of [me, peer, captain]) {
    const page = await print(await session(actor), "#7 · Blue", actor);
    expect(page.has("Worn by")).toBe(false);
    expect(page.text).not.toContain("Player 2");
    expect(JSON.stringify(page.options("Choose a jersey"))).not.toContain(
      "Player",
    );
  }
  const page = await print(await session(captain, group), "#7 · Blue", captain);
  const id = page.id("Worn by");
  // p1 has the other one already.
  const red = await print(await session(captain, group), "#0 · Red", captain);
  expect(red.options("Worn by").map((o) => o.label)).toEqual([
    "Player 1",
    "Player 3",
  ]);
  const refused = [
    await click(id, me, "p2"),
    await click(id, peer, "p2"),
    await click(id.replace(group, train), captain, "p2"),
    await click(id, captain, "p2", 0),
    await click(id, captain),
    await click(id, captain, "stranger"),
    await click(id, captain, "nobody else"),
    await click(red.id("Worn by"), captain, "p1"),
  ];
  expect(refused[5]?.text).toContain("Choose a player on this team");
  expect(refused[7]?.text).toContain("Remove their other jersey first");
  expect(await wearer()).toEqual([{ person_id: "p1", ...seven }]);
  await db((sql) => sql.exec("UPDATE team_hone SET plus_enabled=0"));
  await click(id, captain, "p2");
  expect(await wearer()).toEqual([{ person_id: "p1", ...seven }]);
});

it("tells a Captain which match waits for them, and settles it with their word", async () => {
  await recorded();
  const theirs = async () =>
    print(await session(captain, group), "#7 · Blue", captain);
  const unsure = "0:42 · Player 2 · Not confirmed";
  for (const change of [
    "UPDATE hone_numbers SET disputed=1",
    `UPDATE hone_jobs SET request=json_set(request,'$.assignment.numbers[2].released',json('true'))`,
  ]) {
    await db((sql) => sql.exec(change));
    const page = await theirs();
    expect(page.text).toContain(unsure);
    expect(page.options("Choose a jersey").map((o) => o.description)).toContain(
      unsure,
    );
    const settled = await pick(page, "Worn by", "Player 2", captain);
    expect(settled.text).toContain("0:42 · Player 2");
    expect(settled.text).not.toContain("Not confirmed");
  }
  // Somebody left out is named to nobody.
  await db((sql) =>
    sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES('p1',1)"),
  );
  const hidden = await theirs();
  expect(hidden.text).toContain("Already matched");
  expect(hidden.text).not.toContain("Player 2");
});

it("lets a Captain whose own match waits say who wore any jersey", async () => {
  await recorded();
  await skater("p2", "Player 3");
  await db((sql) =>
    sql.exec(
      "INSERT INTO hone_numbers(job,person_id,number,color,goalie,disputed) SELECT id,'p0',0,9,0,1 FROM hone_jobs",
    ),
  );
  const mine = await print(await session(), "#7 · Blue");
  expect(mine.has("Match my jersey")).toBe(false);
  const theirs = await print(
    await session(captain, group),
    "#7 · Blue",
    captain,
  );
  expect(theirs.options("Worn by").map((o) => o.label)).toEqual([
    "Nobody",
    "Player 2",
    "Player 3",
  ]);
  const other = await pick(theirs, "Worn by", "Player 3", captain);
  expect(other.text).toContain("#7 · Blue** · 0:42 · Player 3");
  // Theirs waits still, so they take no other one for themself.
  const red = await print(other, "#0 · Red", captain);
  expect(red.has("Match my jersey")).toBe(false);
  const own = await print(red, "#0 · Blue", captain);
  expect(own.text).toContain("Player 1 · Not confirmed");
  const settled = await pick(own, "Worn by", "Player 1", captain);
  expect(settled.text).toContain("Your jersey · #0 · Blue");
  expect(settled.has("Remove my match")).toBe(true);
});

it("pages a team of more than 25 players", async () => {
  await recorded();
  for (let i = 10; i < 60; i++) await skater(`q${i}`, `Skater ${i}`);
  const first = await print(
    await session(captain, group),
    "#7 · Blue",
    captain,
  );
  expect(first.has("Previous players")).toBe(false);
  const second = await click(first.id("More players"), captain);
  const third = await click(second.id("More players"), captain);
  expect(third.has("More players")).toBe(false);
  const names = [first, second, third].map((p) =>
    p.options("Worn by").map((o) => o.label),
  );
  expect(names.map((n) => n.length)).toEqual([25, 25, 3]);
  expect(new Set(names.flat()).size).toBe(53);
  expect(
    (await click(third.id("Previous players"), captain)).options("Worn by"),
  ).toEqual(second.options("Worn by"));
  const last = await pick(third, "Worn by", "Skater 59", captain);
  expect(last.text).toContain("0:42 · Skater 59");
  expect(await wearer()).toEqual([{ person_id: "q59", ...seven }]);
  expect((await click(first.id("More players"), captain)).text).toContain(
    "Session changed",
  );
});

it("removes an automatic match and allows only one wearer to claim a print", async () => {
  await recorded();
  const stale = await print(await session(), "#0 · Blue");
  const theirs = await session(peer);
  expect(theirs.text).toContain("Personal coaching** · 1 observation");
  const mine = await print(theirs, "#7 · Blue", peer);
  const removed = await click(mine.id("Remove my match"), peer);
  expect(removed.text).not.toContain("Personal coaching");
  expect((await click(stale.id("Match my jersey"))).text).toContain(
    "Jerseys changed",
  );
  expect(await wearer()).toEqual([]);
  const a = await print(await session(), "#0 · Blue");
  const b = await print(removed, "#0 · Blue", peer);
  const results = await Promise.all([
    click(a.id("Match my jersey")),
    click(b.id("Match my jersey"), peer),
  ]);
  const winner = results.findIndex((p) =>
    p.text.includes("Personal coaching** · 1 observation"),
  );
  expect(winner).toBeGreaterThanOrEqual(0);
  expect(results[1 - winner]?.text).toContain("Jerseys changed");
  expect(await wearer()).toEqual([
    { person_id: `p${winner}`, number: 0, color: 9 },
  ]);
  const loser = winner ? me : peer;
  const unavailable = await print(await session(loser), "#0 · Blue", loser);
  expect(unavailable.text).not.toContain("Personal coaching");
  expect(unavailable.has("Match my jersey")).toBe(false);
  expect(unavailable.has("Remove my match")).toBe(false);
});

it("keeps versionless picks read-only and retires playback on withdrawal or loss of a grant", async () => {
  const game = await recorded();
  const initial = await session(peer);
  const mine = await print(initial, "#7 · Blue", peer);
  await db((sql) => {
    sql.exec("UPDATE hone_numbers SET disputed=1");
  });
  const stale = await click(mine.id("Remove my match"), peer);
  expect(stale.text).toContain("Jerseys changed");
  const hints = await click(initial.id("Refresh"), peer);
  expect(hints.text).not.toContain("Personal coaching");
  const mark = await print(hints, "#0 · Red", peer);
  link(mark, "Jump to jersey", false, {
    section: "replays",
    game,
    replay: "0",
    perspective: "player",
    detail: "0.4",
  });
  expect(mark.has("Match my jersey")).toBe(false);
  expect(mark.has("Remove my match")).toBe(false);
  const editable = await print(await session(), "#0 · Red");
  await db((sql) => {
    sql.exec("UPDATE team_hone SET plus_enabled=0");
  });
  const revoked = await click(editable.id("Match my jersey"));
  expect(revoked.type).toBe(7);
  expect(revoked.has("Watch replay")).toBe(false);
  expect(revoked.has("Open ice")).toBe(false);
  expect(await wearer()).toEqual([{ person_id: "p1", number: 7, color: 9 }]);
  await db((sql) => {
    sql.exec("UPDATE team_hone SET plus_enabled=1");
    sql.exec("UPDATE hone_jobs SET state='withdrawn',active=0");
  });
  const gone = await click(initial.id("Refresh"), peer);
  expect(gone.type).toBe(7);
  expect(gone.text).toContain("Session changed");
  expect(gone.has("Watch replay")).toBe(false);
  expect(gone.has("Choose a jersey")).toBe(false);
});

it("suggests a team jersey on my own Going confirmation only while I have a current grant", async () => {
  const monday = "2026-12-14",
    rinkId = "kraken";
  const key = await runInDurableObject(workshop(), (_, { storage }) => {
    let key = "";
    iceSchedule({ storage }, (sessions) =>
      sessions.map((item) => {
        if (item.kind !== "stick-puck") return item;
        const future = {
          ...item,
          startsAt: iceNow + 900,
          endsAt: iceNow + 4500,
        };
        key = sessionKey(future);
        return future;
      }),
    );
    storage.sql.exec(
      "UPDATE sp_weeks SET version='future',snapshot=json_set(snapshot,'$.version','future')",
    );
    return key;
  });
  const going = (roles = me.roles) =>
    workshop().playerAction(
      { id: userId, name: "Player", roles, permissions: "0" },
      {
        action: "ice-pick",
        kind: "stick-puck",
        monday,
        rinkId,
        key,
        going: true,
        requestId: crypto.randomUUID(),
      },
    );
  const receipt = async (as = me) => {
    const answer = await workshop().handle(
      press(`sp:going:${monday}:${rinkId}`, as),
    );
    return JSON.stringify(answer);
  };
  expect(await receipt()).not.toContain(ICE_JERSEY);
  expect(await going()).toMatchObject({ result: { mine: true, jersey: true } });
  expect(await receipt()).toContain(ICE_JERSEY);
  expect(await receipt(peer)).not.toContain(ICE_JERSEY);
  expect(await receipt(member(userId, []))).not.toContain(ICE_JERSEY);
  await db((sql) => {
    sql.exec("UPDATE team_hone SET plus_granted=0");
  });
  expect(await receipt()).not.toContain(ICE_JERSEY);
  const next = await going();
  expect(next).toMatchObject({ result: { mine: true } });
  expect(next).not.toHaveProperty("result.jersey");
});
