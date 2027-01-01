import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { counted, TEAMS_OFF } from "../src/copy";
import { gameDateTime } from "../src/core/game-clock";
import { giveCredits } from "../src/credits/grants";
import { linkEmoji, messageSize } from "../src/discord-layout";
import { internalPath, publicUrl } from "../src/hosts";
import { parseLocalTime } from "../src/local-time";
import { CANONICAL_ORIGIN } from "../src/origin";
import type { Interaction, Message, ModalComponent } from "../src/protocol";
import { keyOf } from "../src/team/coaching/discord-controls";
import { applyPractice, practiceState } from "../src/team/coaching/practice";
import type { ScrimmageReport } from "../src/team/coaching/scrimmage-types";
import { topics } from "../src/team/coaching/topics";
import { parseTeamId } from "../src/team/discord";
import { leagueSources } from "../src/team/league/source";
import { teamModule } from "../src/team/module";
import { planKey } from "../src/training/away/session";
import { ratingText } from "../src/training/platform";
import { activity, groupLabel } from "../src/training/practice";
import { quickSessions } from "../src/training/sessions";
import { goalieSessionPace, summaries } from "../src/training/summary";
import {
  guildId,
  interaction,
  namespace,
  nextId,
  shown,
  teamsOff,
  userId,
  workshop,
} from "./helpers";
import { partsOf } from "./message-aggregate";
import { formViolations } from "./message-rules";
import { scrimmageFixture } from "./scrimmage-fixture";
import { outbound } from "./setup";
import { seedDivision } from "./strength-fixture";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const team = "00000000-0000-4000-8000-000000000001";
const personal = `tm:me:${team}:train`;
const staff = `tm:me:${team}:group`;
const role = "100000000000000038";
const captainRole = "100000000000000039";
const alternateRole = "100000000000000040";
const actor = (id = userId, roles = [role], permissions = "0") => ({
  user: { id, username: "Skater" },
  roles,
  permissions,
});
const me = actor(),
  captain = actor(userId, [role, captainRole]),
  alternate = actor(userId, [role, alternateRole]);
const peer = actor("100000000000000005"),
  third = actor("100000000000000006"),
  other = actor("100000000000000007");
const current = () => Math.floor(Date.now() / 1000);
const db = <T>(run: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) => run(state.storage.sql));

async function seed() {
  await runInDurableObject(workshop(), (_, state) => {
    const { kv, sql } = state.storage;
    kv.put("guild-id", guildId);
    kv.put("settings", {
      ...kv.get<Record<string, unknown>>("settings"),
      captainRoleId: captainRole,
      alternateRoleId: alternateRole,
    });
    sql.exec(
      "INSERT INTO teams (id,name) VALUES (?,'Ice Owls'),('other','Barn Owls')",
      team,
    );
    sql.exec(
      "INSERT INTO team_roles (team_id,role_id,confirmed_by,confirmed_at) VALUES (?,?,'test',0)",
      team,
      role,
    );
    for (const [i, p] of [me, peer, third, other].entries()) {
      sql.exec(
        "INSERT INTO people(id,name,number) VALUES(?,?,?)",
        `p${i}`,
        `Player ${i + 1}`,
        String(i + 1),
      );
      sql.exec(
        "INSERT INTO profiles(discord_id,person_id,roles) VALUES(?,?,?)",
        p.user.id,
        `p${i}`,
        JSON.stringify(p.roles),
      );
    }
  });
}
const reader = (member = me, staff = false) => ({
  rankRoles: { captainRoleId: captainRole, alternateRoleId: alternateRole },
  teamId: team,
  userId: member.user.id,
  personId: member === peer ? "p1" : "p0",
  staff,
  now: current(),
  priorities: [],
});
const state = (member = me, staff = false) =>
  db((sql) => practiceState(sql, reader(member, staff)));
type Option = { label: string; value: string; description?: string };
type Control = {
  label?: string;
  placeholder?: string;
  custom_id?: string;
  options?: Option[];
  url?: string;
  type: number;
};
function view(response: object) {
  const { type, data } = response as {
    type: number;
    data: Message & { custom_id?: string; title?: string };
  };
  const { lines, controls } = partsOf(data);
  const items = controls as Control[];
  if (type === 9) expect(formViolations(data)).toEqual([]);
  if (type !== 9) {
    expect([4, 7]).toContain(type);
    const filmLink = items.some((n) => n.label === "Watch replay");
    expect(data.flags).toBe(filmLink ? 32836 : 32832);
    expect(JSON.stringify(data)).not.toMatch(
      /skyblue-hockey|Follow camera|Rink camera|test_follow|test_rink_1|\/hone\/replay|\.mp4\b/,
    );
    expect(data.allowed_mentions).toEqual({ parse: [] });
    expect(messageSize(data).components).toBeLessThanOrEqual(40);
    expect(messageSize(data).text).toBeLessThanOrEqual(4000);
    for (const container of data.components ?? [])
      if (container.type === 17)
        for (const row of container.components)
          if (row.type === 1)
            expect(row.components.length).toBeLessThanOrEqual(5);
    const ids = items.flatMap((n) => (n.custom_id ? [n.custom_id] : []));
    expect(new Set(ids).size).toEqual(ids.length);
    for (const id of ids.filter((id) => id.startsWith("tm:me:")))
      expect(parseTeamId(id), id).not.toBeNull();
    for (const n of items.filter((n) => n.type === 3)) {
      expect(n.options?.length).toBeGreaterThan(0);
      expect(n.options?.length).toBeLessThanOrEqual(25);
    }
  }
  // The same choice under the name the Hone+ home gives it.
  const now = (name: string) =>
    ({
      "What to do": "Team review",
      TrainAway: "Off the ice",
      Training: "Hone+",
    })[name];
  // A control on the message, or a choice in "More from Hone+".
  const named = (name?: string): Control | undefined =>
    items.find((i) => i.label === name || i.placeholder === name) ??
    items
      .filter((i) => i.custom_id?.endsWith(":train-more"))
      .flatMap((i) =>
        (i.options ?? [])
          .filter((o) => o.label === name)
          .map((o) => ({ ...i, custom_id: `${i.custom_id}=${o.value}` })),
      )[0];
  const find = (name: string) => {
    const other = now(name);
    return named(name) ?? (other ? named(other) : undefined);
  };
  const control = (name: string) => {
    const found = find(name);
    if (!found)
      throw Error(`No ${name} in ${JSON.stringify({ lines, items })}`);
    return found;
  };
  return {
    type,
    data,
    items,
    text: lines.join("\n"),
    control,
    id: (name: string) => String(control(name).custom_id),
    url: (name: string) => new URL(String(control(name).url)),
    has: (name: string) => !!find(name),
  };
}
const handle = async (i: Interaction) =>
  view(await shown(await workshop().handle(i)));
const press = (
  custom_id: string,
  member = me,
  value?: string,
  flags = 64,
  components?: ModalComponent[],
) => {
  [custom_id = "", value = value] = custom_id.split("=");
  return interaction({
    type: components ? 5 : 3,
    member,
    message: { id: nextId(), flags },
    data: { custom_id, values: value ? [value] : undefined, components },
  });
};
const click = (id: string, member = me, value?: string, flags = 64) =>
  handle(press(id, member, value, flags));
type Page = ReturnType<typeof view>;
/** The whole game, one press past its clip: "Game notes" under More. */
const gameNotes = async (screen: Page, who = me) =>
  screen.has("Game notes") ? click(screen.id("Game notes"), who) : screen;
function appLink(
  page: Page,
  label: string,
  path: string,
  params: Record<string, string>,
) {
  const url = page.url(label);
  expect(url.origin + url.pathname).toBe(publicUrl(path, CANONICAL_ORIGIN));
  expect(url.hash).toBe("");
  expect(url.searchParams.size).toBe(Object.keys(params).length + 3);
  expect(Object.fromEntries(url.searchParams)).toEqual({
    guild: guildId,
    sig: expect.any(String),
    team,
    ...params,
  });
  expect(linkEmoji(url.href)).toBe(
    path === "/apps/player/hone" ? undefined : "game_day",
  );
}
function form(page: Page, fields: Record<string, string>, member = me) {
  expect(page.type).toBe(9);
  const custom = String(page.data.custom_id);
  expect(parseTeamId(custom)).not.toBeNull();
  return handle(
    press(
      custom,
      member,
      undefined,
      64,
      Object.entries(fields).map(([custom_id, value]) => ({
        type: 18,
        component: [
          "query",
          "note",
          "name",
          "weight",
          "count",
          "rest",
        ].includes(custom_id)
          ? { type: 4, custom_id, value }
          : { type: 3, custom_id, values: [value] },
      })),
    ),
  );
}
/** Sends "Log it" with everything left checked. */
const logForm = (page: Page, member = me) => {
  expect(page.type).toBe(9);
  const fields = page.data.components as unknown as {
    component: {
      type: number;
      custom_id: string;
      options: { value: string }[];
    };
  }[];
  return press(
    String(page.data.custom_id),
    member,
    undefined,
    64,
    fields
      .filter(({ component }) => component.type === 22)
      .map(({ component }) => ({
        type: 18,
        component: {
          type: 22,
          custom_id: component.custom_id,
          values: component.options.map((o) => o.value),
        },
      })),
  );
};
/** Submits "Share the plan" with these people picked. */
const shareWith = (
  form: Page,
  members: (typeof me)[],
  member = me,
  note?: string,
) =>
  handle(
    press(String(form.data.custom_id), member, undefined, 64, [
      {
        type: 18,
        component: {
          type: 5,
          custom_id: "who",
          values: members.map((m) => m.user.id),
        },
      },
      ...(note === undefined
        ? []
        : [
            {
              type: 18 as const,
              component: {
                type: 4 as const,
                custom_id: "note",
                value: note,
              },
            },
          ]),
    ]),
  );
async function build(
  group: string,
  minutes = "30",
  member = me,
  scope = personal,
) {
  const plan = await click(`${scope}-plan`, member);
  const from = plan.has("Build a plan")
    ? plan
    : await choose(plan, "More on this plan", member, "presets");
  const modal = await click(from.id("Build a plan"), member);
  return form(modal, { group, minutes }, member);
}
function choose(page: Page, label: string, member = me, value?: string) {
  const menu = page.control(label);
  const selected = menu.options?.find((o) => !value || o.value === value);
  if (!selected) throw Error(`No ${value} in ${JSON.stringify(menu)}`);
  return click(String(menu.custom_id), member, selected.value);
}
/** The two lists under "More from Hone+", or the page itself without them. */
const under =
  (label: string) =>
  (page: ReturnType<typeof view>, who = me) =>
    page.has("More from Hone+") ? click(page.id(label), who) : page;
const filmList = under("Open ice and scrimmages");
const drillsOf = under("Drills and my plan");
// The ready-made sessions sit on My plan where a team has no Hone+.
const sessionsFrom = async (page: Page, member = me) => {
  const at = await drillsOf(page, member);
  const list = ["More training", "Drills and my plan"].find((x) => at.has(x));
  const plan = list ? await choose(at, list, member, "plan") : at;
  if (plan.has("Ready-made plans"))
    return click(plan.id("Ready-made plans"), member);
  return plan.has("More on this plan")
    ? choose(plan, "More on this plan", member, "presets")
    : plan;
};
/** A choice under the workout that is under way. */
const also = (page: Page, label: string) => {
  const menu = page.control("More on this workout");
  const found = menu.options?.find((o) => o.label === label);
  if (!found) throw Error(`No ${label} in ${JSON.stringify(menu)}`);
  return click(String(menu.custom_id), me, found.value);
};
const opened = (page: Page, menu: string, label: string, member = me) => {
  const option = page.control(menu).options?.find((o) => o.label === label);
  if (!option) throw Error(`No ${label} in ${menu}`);
  return choose(page, menu, member, option.value);
};
const menu = async (page: Page, label: string) =>
  opened(await click(page.id("More")), "More on this list", label);
const drillMenus = (page: Page) =>
  page.items.filter((n) => n.custom_id?.includes("-drill:"));
describe("Private training in Discord", () => {
  it("keeps Credits private to the player or the current coaching seat on every press", async () => {
    await seed();
    await db((sql) => {
      sql.exec(
        "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES(?,1,1)",
        team,
      );
      for (const [recipient, amount] of [
        [userId, 3],
        [peer.user.id, 17],
        [null, 25],
      ] as const) {
        expect(
          giveCredits(
            sql,
            {
              teamId: team,
              userId: recipient,
              amount,
              requestId: crypto.randomUUID(),
            },
            other.user.id,
            current(),
          ),
        ).toBe("granted");
      }
    });
    const playerButton = (await drillsOf(await click(personal))).id("Credits");
    const self = await click(playerButton, me, undefined, 0);
    expect(self.type).toBe(4);
    expect(self.text).toContain("Your credits");
    expect(self.text).toContain("33 credits available");
    expect(self.text).not.toMatch(/17 credits|25 credits|Team credits|USD|\$/);
    expect(self.url("Credits").searchParams.get("side")).toMatch(/^credits/);
    expect((await click(playerButton, peer)).text).toContain(
      "47 credits available",
    );
    const teamButton = (
      await drillsOf(await click(staff, captain), captain)
    ).id("Credits");
    const group = await click(teamButton, alternate);
    expect(group.text).toContain("Team credits");
    expect(group.text).toContain("325 credits available");
    expect(group.text).not.toMatch(/Your credits|17 credits|USD|\$/);
    expect(group.url("Credits").searchParams.get("side")).toBe(
      `credits/${team}`,
    );
    expect((await click(teamButton, me)).text).toContain(
      "Training unavailable",
    );
    expect((await click(playerButton, actor(userId, []))).text).toContain(
      "Training unavailable",
    );
  });

  it("enters through the team and profile, rechecking live team, guild, staff and feature grants", async () => {
    await seed();
    const command = await handle(
      interaction({ member: me, data: { name: "team" } }),
    );
    expect(command.id("Training")).toBe("tm:me:-:train");
    const profile = await handle(
      interaction({ member: me, data: { name: "profile" } }),
    );
    // The profile card reaches Training by the tabs under Next.
    const next = await click(profile.id("Next"), me);
    expect(next.id("Training")).toBe("tm:me:-:train");
    // From a public message the reply is a new private one, not an edit.
    const first = await click(next.id("Training"), me, undefined, 0);
    expect(first.type).toBe(4);
    expect(first.has("Reviews")).toBe(false);
    expect(first.has("Group ice")).toBe(false);
    expect((await click(staff, actor(userId, [role], "8"))).text).toContain(
      "Training unavailable",
    );
    expect((await click("tm:me:other:train-library")).text).toContain(
      "Training unavailable",
    );
    const another = nextId();
    const crossServer = await namespace()
      .getByName(another)
      .handle({ ...press(personal), guild_id: another });
    expect(view(crossServer).text).toContain("Training unavailable");
    const menu = String(first.control("More training").custom_id);
    expect((await click(menu, actor(userId, []), "library")).text).toContain(
      "Training unavailable",
    );
    await db((sql) => {
      sql.exec(
        "INSERT INTO team_players(team_id,person_id,added_by,added_at) VALUES('other','p0','test',0)",
      );
      sql.exec("INSERT INTO server_hone(id,enabled) VALUES(1,0)");
    });
    const teams = await click("tm:me:-:train");
    expect((await choose(teams, "Pick a team", me, "other")).text).toContain(
      "Barn Owls",
    );
    expect((await click(menu, me, "library")).text).toContain("70 drills");
    expect((await click(`${personal}-report`)).text).toContain(
      "Review unavailable",
    );
    await db((sql) => {
      sql.exec("UPDATE teams SET archived_at=1 WHERE id=?", team);
    });
    expect((await click(menu, me, "library")).text).toContain(
      "Team unavailable",
    );
  });
  it("opens the other team's screen from the list under More from Hone+", async () => {
    await seed();
    await db((sql) => {
      sql.exec(
        "INSERT INTO team_players(team_id,person_id,added_by,added_at) VALUES('other','p0','test',0)",
      );
      for (const id of [team, "other"])
        sql.exec(
          "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES(?,1,1)",
          id,
        );
    });
    const hub = await click(personal);
    const page = await choose(hub, "More from Hone+", me, "team:other");
    expect(page.text).toContain("Barn Owls");
    expect(page.text).not.toContain("expired");
  });
  it("makes every drill a selectable lesson with a signed animation, technique and guide, and native search", async () => {
    await seed();
    const library = await click(`${personal}-library`);
    expect(library.type).toBe(7);
    const seen = new Set<number>();
    const lists = [
      library,
      await click(`${personal}-library:g`),
    ] as (typeof library)[];
    for (const list of lists) {
      const [menu] = drillMenus(list);
      if (!menu) throw Error("No drills");
      for (const option of menu.options ?? []) {
        if (option.label === "More drills") {
          lists.push(await click(String(menu.custom_id), me, option.value));
          continue;
        }
        const id = Number(option.value.split(".")[0]);
        seen.add(id);
        const lesson = await click(String(menu.custom_id), me, option.value);
        expect(lesson.text).toContain(option.label);
        expect(lesson.id("Back")).toBe(
          `${personal}-library${String(menu.custom_id).endsWith("g") ? ":g" : ""}`,
        );
        expect(lesson.has("Training")).toBe(false);
        for (const label of ["**The mistake:**", "**Better:**"])
          expect(lesson.text).toContain(label);
        const url = lesson.url("Open it");
        expect(internalPath(url)).toBe("/apps/player/hone");
        expect(url.searchParams.get("section")).toBe(String(id));
        expect(url.searchParams.get("detail")).toBe(option.value.split(".")[1]);
        expect(url.searchParams.get("guild")).toBe(guildId);
        expect(url.searchParams.get("team")).toBe(team);
        expect(url.searchParams.has("sig")).toBe(true);
        const part = (name: string) =>
          choose(lesson, "More on this drill", me, name);
        expect((await part("need")).text).toContain("**Setup:**");
        const watch = await part("watch");
        expect(watch.url("Technique video").protocol).toBe("https:");
        expect(watch.url("Guide").protocol).toBe("https:");
      }
    }
    expect(seen).toEqual(new Set(summaries.keys()));
    const skill = async (category: string) =>
      form(await click(library.id("Search drills")), {
        query: "",
        group: "any",
        category,
      });
    const basic = await skill("1");
    expect(drillMenus(basic)[0]?.options?.[0]?.value).toMatch(/^8\./);
    const modal = await click(library.id("Search drills"));
    const found = await form(modal, {
      query: "brakes",
      group: "1s",
      effort: "0",
      level: "0",
      category: "0",
    });
    expect(
      drillMenus(found).flatMap((n) => n.options?.map((o) => o.value)),
    ).toContain("16.1s");
    const empty = await form(modal, { query: "nofindings", group: "any" });
    expect(empty.text).toContain("### No drill");
    await build("1s");
    const goalies = await skill("5");
    expect(
      drillMenus(goalies).flatMap((n) => n.options?.map((o) => o.value)),
    ).toContain("7.1g");
    const planned = await skill("7");
    expect(
      drillMenus(planned)
        .flatMap((n) => n.options?.map((o) => Number(o.value.split(".")[0])))
        .sort(),
    ).toEqual((await state()).plan?.drills.sort());
    expect(outbound).not.toHaveBeenCalled();
  });
  it("links the selected group in both apps and refuses malformed or unavailable setups", async () => {
    await seed();
    for (const [scope, member, path] of [
      [personal, me, "/apps/player/hone"],
      [staff, captain, "/apps/gameday/team/hone"],
    ] as const) {
      const lesson = await click(`${scope}-drill:7.1g`, member);
      for (const group of ["1s", "2s", "3s", "1g", "2g", "3g"]) {
        const changed = await choose(
          lesson,
          "More on this drill",
          member,
          group,
        );
        const url = changed.url("Open it");
        expect(internalPath(url)).toBe(path);
        expect(url.searchParams.get("team")).toBe(team);
        expect(url.searchParams.get("section")).toBe("7");
        expect(url.searchParams.get("detail")).toBe(group);
        expect(url.searchParams.has("game")).toBe(false);
      }
      for (const value of ["4g", "x", "2s.3g", "6.1g"]) {
        const refused = await click(
          lesson.id("More on this drill"),
          member,
          value,
        );
        expect(refused.has("Open it")).toBe(false);
      }
    }
    expect(outbound).not.toHaveBeenCalled();
  });
  it("keeps saved drills and edits current across duplicate delivery, concurrent buttons and app revisions", async () => {
    await seed();
    const drill = await click(`${personal}-drill:8.1s`);
    expect(drill.has("My plan")).toBe(false);
    const save = press(drill.id("Save"));
    const [saved] = await Promise.all([handle(save), handle(save)]);
    expect((await state()).revision).toBe(1);
    expect(saved.has("Unsave")).toBe(true);
    await evictDurableObject(workshop());
    expect((await handle(save)).has("Unsave")).toBe(true);
    expect((await state()).revision).toBe(1);
    expect((await click(drill.id("Add to my plan"))).text).toContain(
      "plan changed",
    );
    const library = await click(`${personal}-saved`);
    expect(library.text).toContain("### 1 saved drill");
    const unsaved = await click(saved.id("Unsave"));
    expect((await state()).favorites).toEqual([]);
    const added = await click(unsaved.id("Add to my plan"));
    expect((await state()).plan?.drills).toEqual([8]);
    expect((await click(added.id("My plan"))).text).toContain(
      "Three-point handles",
    );
    const removed = await click(added.id("Remove from plan"));
    expect((await state()).plan?.drills).toEqual([]);
    const logged = await choose(removed, "More on this drill", me, "log");
    const replay = press(logged.id("Confirm completion"));
    await Promise.all([handle(replay), handle(replay)]);
    expect((await state()).log).toHaveLength(1);
    const log = await click(`${personal}-log`);
    const entry = await choose(log, "Open one");
    const confirm = await click(entry.id("Remove from log"));
    expect((await state()).log).toHaveLength(1);
    expect((await click(confirm.id("Remove from log"))).text).toContain(
      "No sessions logged",
    );
    expect((await state()).log).toHaveLength(0);
  });
  it("starts five long notes in one list and shows a whole one on its own page", async () => {
    await seed();
    const note = "*".repeat(300);
    await db((sql) => {
      for (let n = 0; n < 6; n++)
        applyPractice(sql, reader(), n, {
          op: "complete",
          people: 1,
          goalie: false,
          drills: [8],
          feel: 1,
          note,
        });
    });
    // `handle` holds every message to what Discord takes.
    const list = await click(`${personal}-log`);
    expect(list.text.match(/Ask me again next week/g)).toHaveLength(5);
    expect(list.text).toContain(`${"\\*".repeat(100)}…`);
    const entry = await choose(list, "Open one");
    expect(entry.text).toContain("\\*".repeat(300));
  });
});

describe("Practice sessions in Discord", () => {
  const menu = "Practice sessions";
  it.each([
    [0, 12],
    [12, 24],
    [24, 34],
  ])(
    "previews and saves sessions %i to %i with their exact timing, drills and signed Stride links on base training",
    async (from, to) => {
      await seed();
      await db((sql) => {
        sql.exec("INSERT INTO server_hone(id,enabled) VALUES(1,0)");
      });
      const profile = await handle(
        interaction({ member: me, data: { name: "profile" } }),
      );
      const next = await click(profile.id("Next"));
      let page = await sessionsFrom(await click(next.id("Training")));
      const options = [menu, "More sessions"].flatMap(
        (m) => page.control(m).options ?? [],
      );
      expect(options).toHaveLength(34);
      expect(options.map((o) => o.label)).toEqual(
        quickSessions.map((s) => s.title),
      );
      for (const [i, { title, drills, setup, work, rating }] of [
        ...quickSessions.entries(),
      ].slice(from, to)) {
        const { people, goalie, minutes } = setup;
        const group = `${people}${goalie ? "g" : "s"}`;
        expect(options[i]?.description).toBe(
          `${minutes} minutes, ${groupLabel(people, goalie)}, ${goalie ? `${goalieSessionPace(drills)}, ` : ""}${ratingText(rating)}`,
        );
        const detail = await choose(
          await sessionsFrom(page),
          i < 25 ? menu : "More sessions",
          me,
          String(i),
        );
        expect(detail.text).toContain(title);
        expect(detail.text).toContain(ratingText(rating));
        expect(detail.text).toContain("Warm-up and resets, 4 minutes");
        expect(minutes).toBe(work + 4);
        const url = detail.url("Open in app");
        expect(internalPath(url)).toBe("/apps/player/hone");
        expect(url.searchParams.get("section")).toBe("sessions");
        expect(url.searchParams.get("detail")).toBe(String(i));
        expect(url.searchParams.get("team")).toBe(team);
        expect(url.searchParams.get("guild")).toBe(guildId);
        expect(url.searchParams.has("sig")).toBe(true);
        expect(
          detail.control("View a drill").options?.map((o) => o.value),
        ).toEqual(drills.map((d) => `${d}.${group}`));
        for (const [n, d] of drills.entries()) {
          const x = activity(d, people, goalie);
          expect(detail.text).toContain(
            `${n + 1}. ${x.title}, ${counted(x.minutes, "minute")}`,
          );
          const drill = await choose(
            detail,
            "View a drill",
            me,
            `${d}.${group}`,
          );
          expect(drill.text).toContain(x.title);
          expect(drill.url("Open it").searchParams.get("detail")).toBe(group);
          const watch = await choose(drill, "More on this drill", me, "watch");
          expect(watch.url("Technique video").search).toMatch(/[?&]t=\d+s/);
          expect(drill.has("Back")).toBe(true);
        }
        page = await click(detail.id("Use this plan"));
        if (i > from) {
          expect(page.text).toContain("Replace your plan?");
          expect((await state()).revision).toBe(i - from);
          page = await click(page.id("Replace it"));
        }
        expect(page.has("Start")).toBe(true);
        expect(page.has("Share the plan")).toBe(true);
        expect(await state()).toMatchObject({
          revision: i - from + 1,
          plan: { ...setup, drills, participants: [] },
          log: [],
          shared: [],
        });
      }
      expect(outbound).not.toHaveBeenCalled();
    },
  );
  it("guards both steps of replacement, preserves shares and logs a session only once", async () => {
    await seed();
    const hub = await sessionsFrom(await click(personal));
    const empty = await choose(hub, menu, me, "4");
    const pressOnce = press(empty.id("Use this plan"));
    const [plan] = await Promise.all([handle(pressOnce), handle(pressOnce)]);
    expect((await state()).revision).toBe(1);
    const players = await choose(plan, "More on this plan", me, "players");
    const partner = await choose(players, "Choose skater 1", me, "p0");
    const named = await choose(partner, "Choose skater 2", me, "p1");
    const share = await click(named.id("Share the plan"));
    expect(share.type).toBe(9);
    const detail = await choose(await sessionsFrom(named), menu, me, "9");
    const drill = await choose(detail, "View a drill", me, "7.1g");
    expect((await click(drill.id("Back"))).text).toBe(detail.text);
    const bypass = detail.id("Use this plan").replace("-replace:", "-use:");
    expect((await click(bypass)).text).toContain("plan changed");
    const confirm = await click(detail.id("Use this plan"));
    expect(confirm.text).toContain("clears your player choices");
    expect((await click(confirm.id("Keep my plan"))).text).toBe(detail.text);
    expect((await state()).plan?.participants).toHaveLength(2);
    expect((await state(peer)).shared).toEqual([]);
    await shareWith(share, [peer]);
    for (const id of [
      empty.id("Use this plan"),
      detail.id("Use this plan"),
      confirm.id("Replace it"),
    ])
      expect((await click(id)).text).toContain("plan changed");
    const fresh = await choose(empty, "Other sessions", me, "9");
    const replace = await click(fresh.id("Use this plan"));
    const save = press(replace.id("Replace it"));
    const saved = await handle(save);
    await evictDurableObject(workshop());
    expect((await handle(save)).text).toBe(saved.text);
    expect(await state()).toMatchObject({
      revision: 5,
      plan: { goalie: true, participants: [] },
      log: [],
    });
    expect((await state(peer)).shared.map((s) => s.drills)).toEqual([
      quickSessions[4]?.drills,
    ]);
    expect((await shareWith(share, [peer])).text).toContain("changed");
    let run = await click(saved.id("Start"));
    expect(run.text).toContain("In net");
    for (let n = 1; n < (quickSessions[9]?.drills.length ?? 0); n++)
      run = await click(run.id("Done, next drill"));
    const logging = await click(run.id("Log it"));
    expect((await state()).log).toEqual([]);
    const finish = logForm(logging);
    await Promise.all([handle(finish), handle(finish)]);
    expect((await state()).log).toMatchObject([
      { drills: quickSessions[9]?.drills, minutes: quickSessions[9]?.work },
    ]);
  });
  it("rechecks team and coaching seats for every Rally selection and isolates the group plan", async () => {
    await seed();
    await db(film);
    const teamPage = await handle(
      interaction({ member: captain, data: { name: "team" } }),
    );
    const mine = await click(teamPage.id("Training"), captain);
    const group = await click(mine.id("Group ice"), alternate);
    const groupList = await sessionsFrom(group, alternate);
    expect(mine.has("TrainAway")).toBe(true);
    expect((await drillsOf(mine, captain)).has("Training log")).toBe(true);
    expect(group.has("TrainAway")).toBe(false);
    expect(group.has("Training log")).toBe(false);
    const skills = await click(
      (await drillsOf(group, alternate)).id("Goalies"),
      alternate,
    );
    expect(skills.has("TrainAway")).toBe(false);
    const skill = await choose(skills, "Pick a skill", alternate);
    expect(skill.has("TrainAway")).toBe(false);
    const drill = await choose(skill, "Practice a drill", captain);
    expect(drill.has("Log it")).toBe(false);
    expect(drill.has("Save")).toBe(true);
    const detail = await choose(groupList, menu, captain, "11");
    const url = detail.url("Open in app");
    expect(internalPath(url)).toBe("/apps/gameday/team/hone");
    expect(url.searchParams.get("section")).toBe("sessions");
    expect(url.searchParams.get("detail")).toBe("11");
    expect(url.searchParams.has("sig")).toBe(true);
    expect(JSON.stringify(detail.data)).not.toMatch(
      /private-marker|private-source|Private partner cue|My cue/,
    );
    const use = detail.id("Use this plan");
    for (const member of [me, actor(userId, []), actor(userId, [role], "8")])
      expect((await click(use, member)).text).toContain("Training unavailable");
    expect(
      (await click(use, actor(peer.user.id, [role, captainRole]))).text,
    ).toContain("plan changed");
    expect((await state(peer, true)).plan).toBeNull();
    const groupPlan = await click(use, alternate);
    expect(groupPlan.text).toContain("Group plan");
    expect(groupPlan.has("Log session")).toBe(false);
    expect(groupPlan.has("Training log")).toBe(false);
    let step = await click(groupPlan.id("Start"), captain);
    for (let n = 1; n < (quickSessions[11]?.drills.length ?? 0); n++)
      step = await click(step.id("Done, next drill"), captain);
    expect(step.has("Log it")).toBe(false);
    expect(step.has("End it")).toBe(true);
    expect((await state(me, true)).plan?.drills).toEqual(
      quickSessions[11]?.drills,
    );
    expect((await state()).plan).toBeNull();
    const other = await choose(
      await sessionsFrom(groupPlan, alternate),
      menu,
      alternate,
      "0",
    );
    const replace = await click(other.id("Use this plan"), captain);
    expect((await click(replace.id("Replace it"), me)).text).toContain(
      "Training unavailable",
    );
    await db((sql) => {
      sql.exec("DELETE FROM team_roles WHERE team_id=?", team);
    });
    expect((await click(replace.id("Replace it"), captain)).text).toContain(
      "Training unavailable",
    );
    expect((await choose(groupList, menu, alternate, "0")).text).toContain(
      "Training unavailable",
    );
    expect(outbound).not.toHaveBeenCalled();
  });
  it("returns old group workout buttons to personal training without changing either role", async () => {
    await seed();
    await db(film);
    for (const action of [
      "log",
      "single:0.8.1s",
      "finish:0",
      "complete:0.8.1s",
      "away:skater",
      "away-show:squat",
      "away-start:0.squat",
      "away-log",
    ]) {
      const stale = await click(`${staff}-${action}`, captain);
      expect(stale.id("Training")).toBe(personal);
      expect(stale.id("Group ice")).toBe(staff);
      expect(stale.has("Start")).toBe(false);
    }
    for (const scope of [false, true]) {
      const projection = await state(captain, scope);
      expect(projection.revision).toBe(0);
      expect(projection.log).toEqual([]);
      expect(projection.strength).toBeUndefined();
    }
    expect(outbound).not.toHaveBeenCalled();
  });
  it("refuses empty, malformed and deleted selections without falling back to the first session", async () => {
    await seed();
    const hub = await sessionsFrom(await click(personal));
    for (const value of [undefined, "00", "-1", "0.0", "34", "missing"]) {
      const refused = await click(hub.id(menu), me, value);
      expect(refused.text).toContain("Session unavailable");
      expect(refused.has("Use this plan")).toBe(false);
    }
    const detail = await choose(hub, menu, me, "0");
    for (const other of ["16.2s", "28.1g", undefined])
      expect(
        (await click(detail.id("View a drill"), me, other)).has("Open it"),
      ).toBe(false);
    const use = detail.id("Use this plan");
    expect((await click(use, me, "1")).has("Start")).toBe(false);
    expect((await click(use.replace(".0.", ".1."))).text).toContain(
      "plan changed",
    );
    expect((await state()).revision).toBe(0);
    // Whoever presses a button in the server is in it, whatever the last directory pass missed.
    await db((sql) => {
      sql.exec("UPDATE members SET left_at=1, gone_at=1 WHERE id=?", userId);
    });
    expect((await choose(hub, menu, me, "0")).has("Use this plan")).toBe(true);
    expect(
      await db((sql) =>
        sql
          .exec("SELECT left_at, gone_at FROM members WHERE id=?", userId)
          .one(),
      ),
    ).toEqual({ left_at: null, gone_at: null });
    // Without the team's role the old message opens nothing.
    expect((await choose(hub, menu, { ...me, roles: [] }, "0")).text).toContain(
      "Training unavailable",
    );
    await db((sql) => {
      sql.exec("DELETE FROM teams WHERE id=?", team);
    });
    expect((await click(use)).text).toContain("Training unavailable");
    expect((await state()).revision).toBe(0);
  });
});

describe("Ice plans from Discord", () => {
  it("builds for one to three unnamed people, retains the goalie and logs only upon completion", async () => {
    await seed();
    for (const n of [1, 2, 3])
      for (const g of ["s", "g"]) {
        const plan = await build(`${n}${g}`, "20");
        expect(plan.has("Share the plan")).toBe(true);
        expect((await state()).plan).toMatchObject({
          people: n,
          goalie: g === "g",
          participants: [],
          minutes: 20,
        });
      }
    const plan = await click(`${personal}-plan`);
    let now = await click(plan.id("Start"));
    expect(now.text).toContain("Now:");
    const watch = await choose(now, "More on this drill", me, "watch");
    expect(watch.url("Animated lesson").searchParams.get("detail")).toBe("3g");
    expect(now.text).toContain("Drill 1 of");
    expect((await state()).log).toEqual([]);
    const session = await state();
    for (let i = 1; i < (session.plan?.drills.length ?? 0); i++)
      now = await click(now.id("Done, next drill"));
    const form = await click(now.id("Log it"));
    expect(form.data.components).toHaveLength(3);
    const sent = logForm(form);
    (sent.data as { components: unknown[] }).components.push(
      { type: 18, component: { type: 21, custom_id: "feel", value: "2" } },
      { type: 18, component: { type: 4, custom_id: "note", value: "Head up" } },
    );
    const result = await handle(sent);
    expect(result.text).toContain("Tuesday is logged");
    expect(result.text).toContain("Getting there");
    expect(result.text).toContain("Head up");
    expect((await state()).log[0]).toMatchObject({ feel: 2, note: "Head up" });
    expect((await state()).log[0]).toMatchObject({
      people: 3,
      goalie: true,
      drills: session.plan?.drills,
    });
    expect((await click(now.id("Log it"))).text).toContain("plan changed");
    expect((await state()).log).toHaveLength(1);
    expect((await build("4g")).text).toContain("Choose players");
    expect((await build("1s", "121")).text).toContain("Choose 5 to 120");
  });
  it("refuses stale sharing after a Stride edit and blocks a saved control when Teams is off", async () => {
    await seed();
    const plan = await build("2s");
    const first = await choose(plan, "More on this plan", me, "players");
    const next = await choose(first, "Choose skater 1", me, "p0");
    const complete = await choose(next, "Choose skater 2", me, "p1");
    const confirm = await click(complete.id("Share the plan"));
    const saved = await state();
    const edited = await workshop().honePanel(
      {
        id: userId,
        name: me.user.username,
        roles: me.roles,
        permissions: me.permissions,
      },
      "player",
      team,
      {
        action: "practice",
        requestId: crypto.randomUUID(),
        revision: saved.revision,
        change: {
          op: "edit",
          setup: saved.plan,
          drills: saved.plan?.drills,
          participants: ["p0", "p2"],
        },
      },
    );
    expect(edited).toHaveProperty("result");
    expect((await shareWith(confirm, [peer])).text).toContain("changed");
    expect((await state(peer)).shared).toEqual([]);
    expect((await state()).shared).toEqual([]);
    const updated = await click(complete.id("Share the plan"));
    expect(JSON.stringify(updated.data)).toContain(third.user.id);
    await teamsOff();
    expect((await shareWith(updated, [third])).text).toContain(TEAMS_OFF);
    expect((await state()).shared).toEqual([]);
  });
  it("requires named players, confirms sharing, copies only for recipients, and revokes future access", async () => {
    await seed();
    const plan = await build("3g");
    const goalie = await choose(plan, "More on this plan", me, "players");
    expect(goalie.text).toContain("Choose the goalie");
    const skater = await choose(goalie, "Choose the goalie", me, "p1");
    expect(
      skater.control("Choose skater 1").options?.map((o) => o.value),
    ).not.toContain("p1");
    const second = await choose(skater, "Choose skater 1", me, "p0");
    const named = await choose(second, "Choose skater 2", me, "p2");
    expect(named.text).toContain("Goalie Player 2");
    const share = await click(named.id("Share the plan"));
    expect(share.data.title).toBe("Share the plan");
    expect((await state(peer)).shared).toHaveLength(0);
    const shared = await shareWith(share, [peer, third]);
    expect(
      (await state(peer)).shared[0]?.participants.map((p) => p.id),
    ).toEqual(["p1", "p0", "p2"]);
    const peerList = await click(`${personal}-shared`, peer);
    const mine = await choose(shared, "Open one");
    const theirs = await choose(peerList, "Open one", peer);
    expect(theirs.has("Stop sharing")).toBe(false);
    expect((await click(`${personal}-shared`, other)).text).toContain(
      "No shared plans",
    );
    expect((await click(mine.id("Stop sharing"), peer)).text).toContain(
      "Session unavailable",
    );
    const copy = await click(theirs.id("Copy plan"), peer);
    expect((await state(peer)).plan).toBeNull();
    const copied = await click(copy.id("Copy plan"), peer);
    expect(copied.text).toContain("Plan copied");
    expect((await state(peer)).plan).toEqual({
      ...(await state()).plan,
      shareId: undefined,
    });
    const unshare = await click(mine.id("Stop sharing"));
    expect((await state(peer)).shared).toHaveLength(1);
    await click(unshare.id("Stop sharing"));
    expect((await state(peer)).shared).toEqual([]);
    expect((await click(theirs.id("Copy plan"), peer)).text).toContain(
      "Session unavailable",
    );
    expect((await state(peer)).plan).not.toBeNull();
    expect(outbound).not.toHaveBeenCalled();
  });
  const whoField = (page: Page) =>
    (
      page.data.components as unknown as {
        component: { default_values?: { id: string }[] };
      }[]
    )[0]?.component;
  const shareOrder = async () =>
    (await state()).shared[0]?.participants.map((p) => p.id);
  it("shows a share's note as typed words to its players only, until a block", async () => {
    await seed();
    await build("2s");
    const form = await click(`${personal}-share`);
    const stranger = {
      ...me,
      user: { ...me.user, id: "100000000000000098" },
    };
    for (const members of [[me], [stranger], [peer, third], [peer, peer]]) {
      await shareWith(form, members, me, "hi");
      expect((await state()).shared).toEqual([]);
    }
    await shareWith(form, [peer], me, "x".repeat(201));
    expect((await state()).shared).toEqual([]);
    await shareWith(
      await click(`${personal}-share`),
      [peer],
      me,
      "@everyone [prize](https://e.vil/x)\n### Big ||x||",
    );
    const list = await click(`${personal}-shared`, peer);
    const page = await choose(list, "Open one", peer);
    const line = page.text.split("\n").find((l) => l.includes("Note"));
    expect(line).toBeTruthy();
    expect(line).not.toMatch(/@everyone|\]\(https:\/\/|(?<!\\)\|\|/);
    expect(page.text).not.toMatch(/^### Big/m);
    expect(
      JSON.stringify(await click(`${personal}-shared`, other)),
    ).not.toContain("prize");
    const copy = await click(page.id("Copy plan"), peer);
    await click(copy.id("Copy plan"), peer);
    expect(JSON.stringify((await state(peer)).plan)).not.toContain("prize");
    await db((sql) => {
      sql.exec(
        "INSERT INTO person_blocks VALUES('block',?,?,'player',1)",
        peer.user.id,
        userId,
      );
    });
    expect((await click(`${personal}-shared`, peer)).text).toContain(
      "No shared plans",
    );
  });
  it("asks who is in net before it shares a goalie plan with nobody named", async () => {
    await seed();
    const plan = await build("3g");
    const net = await click(plan.id("Share the plan"));
    expect(net.text).toContain("Who is in net?");
    const share = await choose(net, "Who is in net?", me, "p1");
    expect(share.data.title).toBe("Share the plan");
    expect(whoField(share)?.default_values).toHaveLength(1);
    await shareWith(share, [peer, third]);
    expect(await shareOrder()).toEqual(["p1", "p2", "p0"]);
  });
  it("keeps every named person's place when another one is replaced", async () => {
    await seed();
    const plan = await build("3g");
    const goalie = await choose(plan, "More on this plan", me, "players");
    const skater = await choose(goalie, "Choose the goalie", me, "p1");
    const second = await choose(skater, "Choose skater 1", me, "p2");
    const named = await choose(second, "Choose skater 2", me, "p0");
    await shareWith(await click(named.id("Share the plan")), [peer, other]);
    expect(await shareOrder()).toEqual(["p1", "p3", "p0"]);
  });
  it("shares a plan that keeps a teammate without an account", async () => {
    await seed();
    const plan = await build("3s");
    const first = await choose(plan, "More on this plan", me, "players");
    const named = await choose(first, "Choose skater 1", me, "p1");
    await choose(named, "Choose skater 2", me, "p2");
    await db((sql) => {
      sql.exec("DELETE FROM profiles WHERE person_id='p1'");
      sql.exec(
        "INSERT INTO team_players(team_id,person_id,added_by,added_at) VALUES(?,'p1','test',0)",
        team,
      );
    });
    const page = await click(`${personal}-plan`);
    await shareWith(await click(page.id("Share the plan")), [third]);
    expect(await shareOrder()).toContain("p1");
    expect(await shareOrder()).toHaveLength(3);
  });
  it("changes the copy already shared when the same drills go out again", async () => {
    await seed();
    const plan = await build("3g");
    const net = await click(plan.id("Share the plan"));
    const share = await choose(net, "Who is in net?", me, "p1");
    await shareWith(share, [peer, third]);
    const again = await click(
      (await click(`${personal}-plan`)).id("Share the plan"),
    );
    await shareWith(again, [peer, other]);
    expect((await state()).shared.map((s) => s.participants.length)).toEqual([
      3,
    ]);
    expect(await shareOrder()).toContain("p3");
  });
  it.each([
    ["one named", false],
    ["a teammate without an account", true],
  ])("opens the share form for a plan for three with %s", async (_, gone) => {
    await seed();
    const plan = await build("3s");
    const first = await choose(plan, "More on this plan", me, "players");
    const named = await choose(first, "Choose skater 1", me, "p1");
    if (gone) {
      await choose(named, "Choose skater 2", me, "p2");
      // A player added by hand, who never linked Discord.
      await db((sql) => {
        sql.exec("DELETE FROM profiles WHERE person_id='p1'");
        sql.exec(
          "INSERT INTO team_players(team_id,person_id,added_by,added_at) VALUES(?,'p1','test',0)",
          team,
        );
      });
    }
    const page = await click(`${personal}-plan`);
    const share = await click(page.id("Share the plan"));
    expect(share.data.title).toBe("Share the plan");
    expect(whoField(share)?.default_values).toHaveLength(1);
  });
  it("lets either staff rank plan for others while keeping personal plans separate, including a roster beyond one select", async () => {
    await seed();
    await db((sql) => {
      for (let n = 5; n <= 32; n++) {
        sql.exec(
          "INSERT INTO people(id,name) VALUES(?,?)",
          `t${n}`,
          `Skater ${n}`,
        );
        sql.exec(
          "INSERT INTO team_players(team_id,person_id,added_by,added_at) VALUES(?,?,'test',0)",
          team,
          `t${n}`,
        );
      }
    });
    expect((await click(personal, captain)).id("Group ice")).toBe(staff);
    const plan = await build("2s", "30", alternate, staff);
    const pick = await choose(plan, "More on this plan", alternate, "players");
    expect(pick.control("Choose skater 1").options).toHaveLength(25);
    const next = await click(pick.id("Next page"), alternate);
    expect(next.has("Previous page")).toBe(true);
    const last = await choose(pick, "Choose skater 1", alternate, "p1");
    const ready = await choose(last, "Choose skater 2", captain, "p2");
    const confirm = await click(ready.id("Share the plan"), captain);
    expect((await shareWith(confirm, [peer, third], me)).text).toContain(
      "Training unavailable",
    );
    expect((await state(peer)).shared).toHaveLength(0);
    await shareWith(confirm, [peer, third], alternate);
    expect((await state(peer)).shared).toHaveLength(1);
    expect((await state()).plan).toBeNull();
    expect((await state(me, true)).plan?.participants.map((p) => p.id)).toEqual(
      ["p1", "p2"],
    );
    const turn = await choose(ready, "More on this plan", captain, "players");
    const clear = await click(turn.id("Clear names"), captain);
    expect(clear.has("Share the plan")).toBe(true);
  });
  const ticked = (page: Page) =>
    (
      page.data.components as unknown as {
        component: { type: number; options: { default?: boolean }[] };
      }[]
    )
      .filter(({ component }) => component.type === 22)
      .flatMap(({ component }) => component.options.map((o) => !!o.default));
  const running = async () => {
    await build("2s", "40");
    return click((await click(`${personal}-plan`)).id("Start"));
  };
  it("checks only the drills the run went past in the log form", async () => {
    await seed();
    let run = await running();
    const planned = (await state()).plan?.drills.length ?? 0;
    expect(planned).toBeGreaterThan(2);
    const revision = (await state()).revision;
    run = await click(run.id("Done, next drill"));
    run = await click(run.id("End it"));
    expect((await state()).revision).toBe(revision);
    const form = await choose(run, "More on this plan", me, "finish");
    expect(ticked(form)).toEqual(
      Array.from({ length: planned }, (_, n) => n < 1),
    );
  });
  it("returns on Undo to the drill the home showed after Another", async () => {
    await seed();
    await db((sql) =>
      sql.exec(
        "INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at) VALUES('next',?,?,?,'America/Los_Angeles','2030-01-01','12:00','Wolves','manual','scheduled',0,0)",
        team,
        current() + 3 * 86400,
        current() + 3 * 86400 + 3600,
      ),
    );
    const heading = (page: Page) =>
      page.text.match(/### [^:]*:\d\d [AP]M: ([^,]+)/)?.[1];
    const first = await click(personal);
    const other = await click(first.id("Another"));
    expect(heading(other)).not.toBe(heading(first));
    const weekday = other.items.find((n) => n.label?.startsWith("Set for "));
    const set = await click(String(weekday?.custom_id));
    const undone = await click(set.id("Undo"));
    expect(heading(undone)).toBe(heading(other));
  });
  it("returns from a drill to the log entry it was opened in", async () => {
    await seed();
    let run = await running();
    const planned = (await state()).plan?.drills.length ?? 0;
    for (let n = 1; n < planned; n++)
      run = await click(run.id("Done, next drill"));
    const form = await click(run.id("Log it"));
    expect(ticked(form).every(Boolean)).toBe(true);
    await handle(logForm(form));
    const entry = await choose(await click(`${personal}-log`), "Open one", me);
    const drill = await choose(entry, "Pick a drill");
    expect((await click(drill.id("Back"))).text).toBe(entry.text);
  });
  it("tells each role by its letter where only the reader is named", async () => {
    await seed();
    const plan = await build("2s");
    const players = await choose(plan, "More on this plan", me, "players");
    const named = await choose(players, "Choose skater 1", me, "p0");
    const back = await click(named.id("My plan"));
    const run = await click(back.id("Start"));
    // The reader is the drill's A, so the other one is B, though told first.
    expect(run.text).toMatch(/\*\*Now:\*\* B /);
  });
  it("tells a game's time in its own zone and a log's day in the server's", async () => {
    await seed();
    // Tuesday 2030-01-01 at 12:00 UTC: already Wednesday in Auckland.
    vi.setSystemTime(Date.UTC(2030, 0, 1, 12));
    try {
      await runInDurableObject(workshop(), (_, { storage }) => {
        storage.kv.put("settings", {
          ...storage.kv.get<Record<string, unknown>>("settings"),
          timeZone: "Pacific/Auckland",
        });
        storage.sql.exec(
          "INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at) VALUES('next',?,?,?,'America/New_York','2030-01-05','13:00','Wolves','manual','scheduled',0,0)",
          team,
          Date.UTC(2030, 0, 5, 18) / 1000,
          Date.UTC(2030, 0, 5, 19) / 1000,
        );
      });
      const home = await click(personal);
      expect(home.text).toMatch(/### Sat 1:00\sPM: /);
      let run = await running();
      const planned = (await state()).plan?.drills.length ?? 0;
      for (let n = 1; n < planned; n++)
        run = await click(run.id("Done, next drill"));
      const form = await click(run.id("Log it"));
      const logged = await handle(logForm(form));
      expect(JSON.stringify(logged)).toContain("Wednesday is logged");
    } finally {
      vi.useRealTimers();
    }
  });
});

function games(sql: SqlStorage) {
  for (const [id, at, status] of [
    ["past", current() - 86400, "final"],
    ["upcoming", current() + 86400, "scheduled"],
  ] as const)
    sql.exec(
      `INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at)
      VALUES(?,?,?,?,'America/Los_Angeles','2030-01-01','12:00','Wolves','manual',?,0,0)`,
      id,
      team,
      at,
      at + 3600,
      status,
    );
  sql.exec(
    "UPDATE games SET goals_for=4,goals_against=3,result_source='league' WHERE id='past'",
  );
}
const filmJob = "10000000-0000-4000-8000-000000000002";
function film(sql: SqlStorage, kind: "game" | "scrimmage" = "game") {
  games(sql);
  if (kind === "scrimmage")
    sql.exec("UPDATE games SET kind='scrimmage' WHERE id='past'");
  sql.exec(
    "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES(?,1,1)",
    team,
  );
  for (const [person, number, focus] of [
    ["p0", 1, "My cue"],
    ["p1", 2, "Private partner cue"],
  ] as const)
    sql.exec(
      "INSERT INTO game_film(game_id,person_id,report) VALUES('past',?,?)",
      person,
      JSON.stringify({
        number,
        role: "skater",
        seconds: 100,
        shifts: 2,
        longest: 51,
        goalsFor: 0,
        goalsAgainst: 1,
        partners: [],
        url: "",
        focus,
      }),
    );
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active)
    VALUES(?,?,'past','past','own',?,'staff','complete',0,0,?,?,?,'Ice Owls','Wolves','home','{}','{}',1)`,
    filmJob,
    team,
    kind,
    current() - 86400,
    JSON.stringify(["local", team]),
    JSON.stringify(["name", "wolves"]),
  );
  if (kind === "scrimmage")
    sql.exec(
      "UPDATE hone_jobs SET request=? WHERE id=?",
      JSON.stringify({
        assignment: {
          numbers: [
            { number: 1, color: 14, goalie: false },
            { number: 2, color: 14, goalie: false },
          ],
        },
      }),
      filmJob,
    );
  sql.exec(
    "INSERT INTO hone_numbers(job,person_id,number,goalie) VALUES(?1,'p0',1,0),(?1,'p1',2,0)",
    filmJob,
  );
  sql.exec(
    `INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires) VALUES
      ('private-marker',?1,'private-source','rink',1,12,5,91,?2),
      ('shared-example',?1,'bench-source','rink',70,80,75,91,?2)`,
    filmJob,
    current() + 86400,
  );
  sql.exec(`INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at) VALUES
    ('private-marker','home','touch',0,0.9,1,5),
    ('private-marker','home','support',1,0.9,1,5),
    ('private-marker','home','finish',0,0.9,2,5),
    ('shared-example','away','scout1',1,0.9,NULL,75)`);
  if (kind === "scrimmage") {
    sql.exec("UPDATE hone_numbers SET color=14 WHERE job=?", filmJob);
    sql.exec(
      "UPDATE hone_reads SET jersey=1400+jersey WHERE clip='private-marker'",
    );
  }
}

const clubKey = (name: string) => JSON.stringify(["name", name.toLowerCase()]);
const wolves = keyOf(clubKey("Wolves"));
const rallyHone = "/apps/gameday/team/hone";

// Both clubs can have the same observation on the very same scouting clip.
function scoutingFixture(
  sql: SqlStorage,
  id: string,
  home: string,
  away: string,
  at: number,
) {
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,home_ref,away_ref,home_name,away_name,request,quote,active)
     VALUES(?1,?2,?1,'medium','game','staff','complete',0,0,?3,?3+3600,?4,?5,?6,?7,'{}','{}',1)`,
    id,
    team,
    at,
    clubKey(home),
    clubKey(away),
    home,
    away,
  );
  sql.exec(
    `INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires)
     VALUES(?1,?2,'source','rink',10,18,14,95,?3)`,
    `marker-${id}`,
    id,
    current() + 86400,
  );
  sql.exec(
    `INSERT INTO hone_reads(clip,side,metric,observed,confidence,at)
     VALUES(?1,'home','scout1',1,0.95,14),(?1,'away','scout1',1,0.95,14)`,
    `marker-${id}`,
  );
}

describe("Private scouting", () => {
  it("keeps the club, finding and game through both Rally links and separates our own reads", async () => {
    await seed();
    await db((sql) => {
      film(sql);
      scoutingFixture(
        sql,
        "other-game",
        "Wolves",
        "Ice Owls",
        current() - 86400 + 7200,
      );
      sql.exec(`INSERT INTO hone_reads(clip,side,metric,observed,confidence,at)
        VALUES('marker-other-game','home','scout4',1,0.95,14)`);
    });
    const report = await click(`${staff}-scout`, captain);
    appLink(report, "Full scouting", rallyHone, {
      section: "scouting",
      detail: `${wolves}.scout1`,
    });
    appLink(report, "Lines", rallyHone, {
      section: "matchups",
      detail: wolves,
    });
    expect(report.text).toContain("2 of 2");
    expect(report.text).toContain("2 games");
    expect(report.text).toContain("Use short backward pushes");
    expect(report.text).not.toContain("Check up the wall");
    expect(report.text).toContain("Goalie");
    expect(report.text).toContain("Lines");
    expect(report.has("Bench cues")).toBe(true);
    expect(report.has("Game focus")).toBe(false);
    const dates = report.control("Pick a game").options ?? [];
    expect(dates).toHaveLength(3);
    expect(dates.slice(1).map((o) => o.label)).toEqual([
      expect.stringMatching(/6:00.*AM/),
      expect.stringMatching(/4:00.*AM/),
    ]);
    const past = await choose(report, "Pick a game", alternate, keyOf("past"));
    appLink(past, "Full scouting", rallyHone, {
      section: "scouting",
      detail: `${wolves}.scout1`,
      game: "past",
    });
    appLink(past, "Lines", rallyHone, {
      section: "matchups",
      detail: wolves,
      game: "past",
    });
    expect(past.text).toContain("1 of 1");
    expect(past.text).toContain("Wall receptions");
    const other = await choose(
      report,
      "Pick a game",
      captain,
      keyOf("other-game"),
    );
    appLink(other, "Full scouting", rallyHone, {
      section: "scouting",
      detail: `${wolves}.scout1`,
      game: "other-game",
    });
    expect(other.text).not.toMatch(/Wall receptions|Shots on target/);
    expect(other.text).toContain("Ice Owls");
    expect(other.has("Lines")).toBe(false);
    const inside = await choose(report, "Pick a finding", alternate, "scout4");
    expect(inside.text).toContain("Check up the wall");
    expect(inside.text).not.toContain("Use short backward pushes");
    expect(inside.control("Practice a drill").options?.[0]?.value).toBe("2.2s");
    appLink(inside, "Full scouting", rallyHone, {
      section: "scouting",
      detail: `${wolves}.scout4`,
    });
    const dated = await choose(
      inside,
      "Pick a game",
      alternate,
      keyOf("other-game"),
    );
    appLink(dated, "Full scouting", rallyHone, {
      section: "scouting",
      detail: `${wolves}.scout4`,
      game: "other-game",
    });
    const focus = keyOf(["opponent", "scout4", null, clubKey("Wolves"), false]);
    appLink(inside, "Game focus", rallyHone, {
      section: "focus",
      detail: focus,
    });
    appLink(dated, "Game focus", rallyHone, {
      section: "focus",
      detail: focus,
      game: "other-game",
    });
    const switched = await choose(other, "Pick a finding", alternate, "scout4");
    expect(switched.url("Full scouting").href).toBe(
      dated.url("Full scouting").href,
    );
    expect(switched.text).toBe(dated.text);
    const overall = await choose(dated, "Pick a game", alternate, "all");
    expect(overall.url("Full scouting").href).toBe(
      inside.url("Full scouting").href,
    );
    const owls = await choose(
      report,
      "Pick an opponent",
      captain,
      keyOf(clubKey("Ice Owls")),
    );
    appLink(owls, "Full scouting", rallyHone, {
      section: "scouting",
      detail: `${keyOf(clubKey("Ice Owls"))}.scout1`,
    });
    expect(owls.has("Bench cues")).toBe(false);
    expect(owls.has("Lines")).toBe(false);
    expect(owls.has("Game focus")).toBe(false);
    for (const page of [report, past, other, dated, inside, owls]) {
      expect(page.type).toBe(7);
      expect(JSON.stringify(page.data)).not.toMatch(
        /marker-other-game|shared-example|private-marker|private-source|section=example|section=replays|…/,
      );
    }
    expect(outbound).not.toHaveBeenCalled();
  });

  it("dates a direct meeting with only opponent evidence without inventing our response", async () => {
    await seed();
    await db((sql) => {
      film(sql);
      sql.exec(`DELETE FROM hone_reads WHERE side='home';
        UPDATE teams SET name='Wolves' WHERE id='other';
        UPDATE games SET opponent_team_id='other' WHERE id='past';
        UPDATE hone_jobs SET away_ref=json_array('club','other') WHERE game_id='past'`);
    });
    const club = keyOf(JSON.stringify(["club", "other"]));
    const page = await click(`${staff}-scout:${club}`, alternate);
    const past = await choose(page, "Pick a game", captain, keyOf("past"));
    appLink(past, "Lines", rallyHone, {
      section: "matchups",
      detail: club,
      game: "past",
    });
    expect(past.text).toContain("1 matching clip");
    expect(past.text).not.toMatch(/Our plays|Wall receptions|Shots on target/);
    expect(
      past.control("Practice a drill").options?.map((o) => o.value),
    ).toEqual(page.control("Practice a drill").options?.map((o) => o.value));
  });

  /** The archive's evening of the scrimmage "past", p0's jersey linked. */
  const archived = (sql: SqlStorage) => {
    film(sql, "scrimmage");
    // The archive's film ran while the game did.
    const { startsAt } = sql
      .exec<{ startsAt: number }>(
        "SELECT starts_at AS startsAt FROM games WHERE id='past'",
      )
      .one();
    const date = gameDateTime(startsAt).toPlainDate().toString();
    sql.exec(
      "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES(?,?,?)",
      team,
      date,
      // The sweater the game's film gives p0, or the two would disagree.
      JSON.stringify({
        ...scrimmageFixture(date),
        startsAt,
        endsAt: startsAt + 430,
      }).replaceAll('"number":8', '"number":1'),
    );
    sql.exec(
      "INSERT INTO hone_scrimmage_links(team_id,local_date,number,person_id) VALUES(?,?,1,'p0')",
      team,
      date,
    );
    return keyOf(`scrimmage-${date}`);
  };

  it("lists a scrimmage once where the archive has its evening too", async () => {
    await seed();
    await db((sql) => {
      archived(sql);
    });
    const page = await click(`${staff}-review`, captain);
    // One date needs no choice between dates.
    expect(page.has("Pick a game")).toBe(false);
  });

  it("gives a player one review of that scrimmage, with its plays", async () => {
    await seed();
    let old = "";
    await db((sql) => {
      old = archived(sql);
    });
    const page = await gameNotes(await click(`${personal}-review`));
    expect(page.has("Pick a game")).toBe(false);
    expect(page.text).toContain("Show your blade a stick length");
    // "Reviews" on the scrimmage, and older messages, ask by the archive's key.
    const asked = await gameNotes(await click(`${personal}-review:${old}`));
    expect(asked.text).toBe(page.text);
  });

  it("keeps Not my number where only the archive read the jersey", async () => {
    await seed();
    await db((sql) => {
      archived(sql);
      sql.exec("DELETE FROM hone_numbers WHERE person_id='p0'");
      sql.exec("DELETE FROM game_film WHERE person_id='p0'");
      // The game's own recording still makes it one of the two.
      sql.exec(
        `UPDATE hone_jobs SET ends_at=(SELECT ends_at FROM games WHERE id='past'),
          coverage='{"replay":{"parts":180,"mapped":true}}' WHERE id=?`,
        filmJob,
      );
    });
    const review = await gameNotes(await click(`${personal}-review`));
    const confirm = await click(review.id("Not my number"));
    expect((await click(confirm.id("Remove it"))).text).toContain(
      "Removed from your reviews",
    );
  });

  it("keeps expired hits in the count, separates other looks and excludes unclear reads", async () => {
    await seed();
    await db((sql) => {
      film(sql);
      sql.exec(`UPDATE hone_clips SET expires=0 WHERE id='shared-example';
        INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires)
          SELECT 'miss',job,'miss-source',angle,91,99,95,score,expires FROM hone_clips WHERE id='private-marker';
        INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires)
          SELECT 'uncertain',job,'uncertain-source',angle,111,119,115,score,expires FROM hone_clips WHERE id='private-marker';
        INSERT INTO hone_reads(clip,side,metric,observed,confidence,at) VALUES
          ('miss','away','scout1',0,0.95,95),('uncertain','away','scout1',NULL,0.95,115)`);
    });
    const page = await click(`${staff}-scout`, alternate);
    const past = await choose(page, "Pick a game", captain, keyOf("past"));
    expect(past.text).toContain("1 of 2");
    expect(past.text).not.toContain("excluded");
    expect(past.text).toContain("No matching clips, 1 other look");
    expect(page.control("Pick a game").options?.[1]?.description).toContain(
      "1 of 2, No matching clips, 1 other look",
    );
    await db((sql) => {
      sql.exec("UPDATE hone_clips SET expires=0");
    });
    const expired = await choose(page, "Pick a game", captain, keyOf("past"));
    expect(expired.text).toContain("1 of 2");
    expect(expired.text).toContain("No clips left");
    expect(expired.has("Full scouting")).toBe(true);
    expect(expired.text).not.toContain("other look");
    expect(outbound).not.toHaveBeenCalled();
  });

  it("does not claim a tendency or prescribe its counter on a date with only misses", async () => {
    await seed();
    await db((sql) => {
      film(sql);
      scoutingFixture(sql, "different", "Wolves", "Ice Owls", current() - 7200);
      sql.exec(
        "UPDATE hone_reads SET observed=0 WHERE clip='marker-different' AND side='home'",
      );
    });
    const page = await click(`${staff}-scout`, captain);
    const misses = await choose(
      page,
      "Pick a game",
      captain,
      keyOf("different"),
    );
    expect(misses.text).toContain("0 of 1");
    expect(misses.text).toContain("No matching clips, 1 other look");
    expect(misses.text).not.toContain(topics.scout1.observed);
    expect(misses.text).not.toContain(topics.scout1.action);
    expect(misses.has("Practice a drill")).toBe(false);
    expect(misses.has("Game focus")).toBe(false);
    expect(misses.has("Lines")).toBe(false);
  });

  it("rechecks the exact club, game, role and bench target after eviction", async () => {
    await seed();
    await db((sql) => {
      film(sql);
      scoutingFixture(sql, "second", "Ice Owls", "Wolves", current() - 7200);
      sql.exec(`INSERT INTO hone_reads(clip,side,metric,observed,confidence,at)
        VALUES('marker-second','away','scout4',1,0.95,14)`);
    });
    const report = await click(`${staff}-scout`, captain);
    const bench = report.id("Bench cues");
    expect((await click(bench, alternate)).text).toContain("Wide entries");
    const pick = report.id("Pick a finding");
    const game = report.id("Pick a game");
    const selected = await choose(report, "Pick a finding", captain, "scout4");
    const expiredDate = await click(
      selected.id("Pick a game"),
      captain,
      keyOf("past"),
    );
    expect(expiredDate.text).toContain("Game unavailable");
    await evictDurableObject(workshop());
    await db((sql) => {
      sql.exec("UPDATE games SET opponent='Ice Owls' WHERE id='upcoming'");
    });
    const changed = await click(bench, captain);
    expect(changed.text).toContain("Game changed");
    expect(changed.has("Who’s in")).toBe(false);
    const currentClub = await click(`${staff}-scout`, captain);
    expect(currentClub.url("Full scouting").searchParams.get("detail")).toBe(
      `${keyOf(clubKey("Ice Owls"))}.scout1`,
    );
    expect(currentClub.has("Bench cues")).toBe(true);
    const prior = await click(pick, alternate, "scout4");
    expect(prior.url("Full scouting").href).toBe(
      selected.url("Full scouting").href,
    );
    expect(prior.has("Bench cues")).toBe(false);
    expect(prior.has("Game focus")).toBe(false);
    for (const invalid of [
      await click(pick, me, "scout4"),
      await click(pick.replace(":group-", ":train-"), captain, "scout4"),
      await click(pick, captain, "support"),
      await click(pick, captain),
      await click(`${pick}..x`, captain, "scout1"),
      await click(game, captain, keyOf("upcoming")),
      await click(game, captain, "past"),
    ]) {
      expect(invalid.has("Full scouting")).toBe(false);
      expect(invalid.text).not.toMatch(
        /Wolves|Ice Owls|Inside pressure|Wide entries/,
      );
    }
    await db((sql) => {
      sql.exec("UPDATE hone_jobs SET active=0 WHERE id='second'");
    });
    expect((await click(pick, alternate, "scout4")).text).toContain(
      "Finding unavailable",
    );
    expect((await click(game, alternate, keyOf("second"))).text).toContain(
      "Game unavailable",
    );
    expect(
      (
        await click(
          currentClub.id("Pick an opponent"),
          captain,
          keyOf(clubKey("Ice Owls")),
        )
      ).text,
    ).toContain("Report unavailable");
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_enabled=0");
    });
    expect((await click(game, alternate, keyOf("past"))).text).toContain(
      "Scouting unavailable",
    );
    expect(outbound).not.toHaveBeenCalled();
  });

  it("keeps opponent pages, double-digit samples and private controls within Discord limits", async () => {
    await seed();
    const club = (i: number) => `Ice Owls ${"western ".repeat(13)}slot ${i}`;
    await db((sql) => {
      film(sql);
      for (let i = 1; i <= 27; i++)
        scoutingFixture(
          sql,
          `date-${i}`,
          "Wolves",
          club(i),
          current() - i * 86400 - 7200,
        );
    });
    const page = await click(`${staff}-scout`, alternate);
    const dates = page.control("Pick a game").options ?? [];
    expect(dates).toHaveLength(11);
    expect(dates.at(-1)?.description).toContain("slot 9, 1 of 1");
    expect(page.text).toContain(club(1));
    expect(page.text).toContain("10 of 10");
    expect(page.text).toContain("10 matching clips");
    expect(page.text).not.toContain("…");
    expect(page.control("Pick an opponent").options).toHaveLength(25);
    const next = await click(page.id("Next"), captain);
    expect(next.control("Pick an opponent").options).toHaveLength(3);
    const lastClub = next.control("Pick an opponent").options?.at(-1);
    expect(lastClub?.description).toContain("slot 27, 1 game");
    expect(lastClub?.value).toBe(keyOf(clubKey(club(27))));
    expect(next.text).toContain(club(25));
    expect(next.has("Next")).toBe(false);
    expect(next.has("Bench cues")).toBe(false);
    expect(next.has("Lines")).toBe(false);
    const prev = await click(next.id("Previous"), alternate);
    expect(prev.control("Pick an opponent").options).toEqual(
      page.control("Pick an opponent").options,
    );
    const last = await choose(page, "Pick a game", captain, keyOf("date-9"));
    expect(last.url("Full scouting").searchParams.get("game")).toBe("date-9");
    for (const p of [page, next, prev, last])
      for (const item of p.items) {
        expect(item.custom_id?.length ?? 0).toBeLessThanOrEqual(100);
        for (const o of item.options ?? []) {
          expect(o.label.length).toBeLessThanOrEqual(100);
          expect(o.description?.length ?? 0).toBeLessThanOrEqual(100);
        }
      }
    expect(outbound).not.toHaveBeenCalled();
  });
});

describe("Review and game prep", () => {
  it("links only the selected game’s own replay and never promotes a scouting clip", async () => {
    await seed();
    await db(film);
    expect(
      (await filmList(await click(personal)))
        .url("All film")
        .searchParams.get("section"),
    ).toBe("watch");
    // A replay for the same opponent on another date is not this review.
    await db((sql) => {
      sql.exec(`INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at)
        SELECT 'previous',team_id,starts_at-86400,ends_at-86400,time_zone,'2029-12-31',local_time,opponent,source,status,0,0
        FROM games WHERE id='past'`);
      sql.exec(
        `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active,coverage)
        SELECT '10000000-0000-4000-8000-000000000001',team_id,'previous','previous',level,kind,owner,state,0,0,
        starts_at-86400,starts_at-86400+3600,home_ref,away_ref,home_name,away_name,our_side,request,quote,active,'{"replay":{"parts":180,"mapped":true}}'
        FROM hone_jobs WHERE id=?`,
        filmJob,
      );
    });
    expect(
      (await filmList(await click(personal)))
        .url("All film")
        .searchParams.get("section"),
    ).toBe("replays");
    expect((await click(`${personal}-report`)).has("Watch replay")).toBe(false);
    await db((sql) => {
      sql.exec(
        `UPDATE hone_jobs SET ends_at=starts_at+3600, coverage='{"replay":{"parts":180,"mapped":true}}' WHERE id=?`,
        filmJob,
      );
    });
    for (const [scope, member, path, label] of [
      [personal, me, "/apps/player/hone", "Reviews"],
      [staff, captain, "/apps/gameday/team/hone", "Reviews"],
      [staff, alternate, "/apps/gameday/team/hone", "Reviews"],
    ] as const) {
      const home = await click(scope, member);
      // The staff screen is the group's own; the Hone+ home is the player's.
      if (scope === personal)
        expect(home.url("Privacy").searchParams.get("section")).toBe("privacy");
      appLink(await filmList(home, member), "All film", path, {
        section: "replays",
      });
      const review = await gameNotes(
        await click(home.id(label), member),
        member,
      );
      appLink(review, "Watch replay", path, {
        section: "replays",
        game: `game-${filmJob}`,
        replay: "0",
      });
      expect(JSON.stringify(review.data)).not.toMatch(
        /private-source|private-marker/,
      );
    }
    const scout = await click(`${staff}-scout`, captain);
    expect(scout.has("Watch replay")).toBe(false);
    expect(scout.has("All film")).toBe(false);
    expect(scout.url("Full scouting").searchParams.get("section")).toBe(
      "scouting",
    );
    await db((sql) => {
      sql.exec("DELETE FROM hone_clips");
      sql.exec("DELETE FROM game_film");
    });
    expect((await filmList(await click(personal))).has("All film")).toBe(true);
    expect(
      (await click(staff, actor(userId, [role], "8"))).has("All film"),
    ).toBe(false);
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0");
    });
    for (const [scope, member] of [
      [personal, me],
      [staff, captain],
    ] as const) {
      expect(
        (await filmList(await click(scope, member), member)).has("All film"),
      ).toBe(false);
      expect((await click(`${scope}-report`, member)).has("Watch replay")).toBe(
        false,
      );
    }
    expect(outbound).not.toHaveBeenCalled();
  });
  it("shows the same clock, measured zones and two longest overlaps only on the player's private recaps", async () => {
    await seed();
    const chart = "https://skyblue-hockey.pages.dev/2030-01-01/1/";
    await db((sql) => {
      film(sql, "scrimmage");
      sql.exec(
        "UPDATE game_film SET report=json_patch(report,?) WHERE person_id='p0'",
        JSON.stringify({
          url: chart,
          seconds: 244,
          shifts: 4,
          longest: 88,
          shiftSeconds: [50, 51, 55, 88],
          neutral: 23,
          located: 73,
          estimatedEdges: 1,
          offensive: 32,
          defensive: 45,
          partners: [
            { number: 53, seconds: 38 },
            { number: 26, seconds: 65 },
            { number: 72, seconds: 127 },
          ],
        }),
      );
    });
    const training = `tm:me:${team}:film`;
    const stats = await click(training, me, undefined, 0);
    const clip = await click(stats.id("Reviews"), me, undefined, 0);
    const review = await gameNotes(clip);
    for (const page of [
      stats,
      review,
      await choose(review, "Pick a finding"),
    ]) {
      expect(page.text).toContain(
        "4:04 on ice, 4 shifts, 1:01 average, 1:28 longest",
      );
      expect(page.text).toContain(
        "**Zone time**: Offensive 32%, Neutral 23%, Defensive 45%",
      );
      expect(page.text).toContain("**Shift lengths**: 0:50, 0:51, 0:55, 1:28");
      expect(page.text).toContain("1 estimated start or end");
      expect(page.text).toContain("**Shared ice**: #72 for 2:07, #26 for 1:05");
      expect(page.text).not.toMatch(/#53|chemistry|skyblue-hockey|…/);
      expect(page.has("Shift chart")).toBe(false);
      expect(page.has("Watch replay")).toBe(false);
    }
    expect(stats.type).toBe(4);
    // The review comes with its picture, drawn after the answer.
    expect(clip.type).toBe(7);
    expect(await workshop().handle(press(training))).toMatchObject({
      type: 7,
      data: { flags: 32768 | 64 },
    });
    for (const page of [
      await click(training, peer, undefined, 0),
      await click(`${personal}-report`, peer),
      await click(`${staff}-report`, captain),
    ]) {
      expect(page.has("Shift chart")).toBe(false);
      expect(page.text).not.toMatch(
        /Zone time|Shared ice|#72|4:04 on ice|32%|45%/,
      );
    }
    expect(outbound).not.toHaveBeenCalled();
  });
  it("keeps a measured zero, omits missing zones and rejects a chart for another jersey", async () => {
    await seed();
    await db((sql) => {
      film(sql, "scrimmage");
      sql.exec(`UPDATE game_film SET report=json_set(report,
        '$.shifts',1,'$.longest',100,
        '$.offensive',0)
        WHERE person_id='p0'`);
    });
    for (const id of [`${personal}-report`, `tm:me:${team}:film`]) {
      const page = await click(id, me, undefined, 0);
      expect(page.text).toContain("1:40 on ice, 1 shift, 1:40 longest");
      expect(page.text).toContain("**Zone time**: Offensive 0%");
      expect(page.text).not.toMatch(
        /\d:\d\d average|(?:Defensive|Neutral) \d+%|\*\*Shared ice\*\*/,
      );
      expect(page.has("Shift chart")).toBe(false);
      expect(JSON.stringify(page.data)).not.toContain("skyblue-hockey");
    }
    await db((sql) => {
      sql.exec(`UPDATE game_film SET report=json_set(report,
        '$.url','https://skyblue-hockey.pages.dev/2030-01-01/2/') WHERE person_id='p0'`);
    });
    for (const id of [`${personal}-report`, `tm:me:${team}:film`]) {
      const page = await click(id, me, undefined, 0);
      expect(page.has("Shift chart")).toBe(false);
      expect(page.text).not.toMatch(/1:40 on ice|Zone time/);
      expect(JSON.stringify(page.data)).not.toContain("skyblue-hockey");
    }
    expect(outbound).not.toHaveBeenCalled();
  });
  it("keeps support and two-forechecker exits at three skaters despite a solo plan", async () => {
    await seed();
    await db((sql) => {
      film(sql);
      sql.exec("UPDATE hone_reads SET metric='press2' WHERE metric='touch'");
    });
    await build("1s");
    const review = await click(`${personal}-report`);
    for (const key of ["support", "press2"]) {
      const finding = await choose(review, "Pick a finding", me, key);
      const drill = await choose(finding, "Practice a drill", me, "1.3s");
      expect(drill.text).toContain("Low outlet");
      expect(drill.url("Open it").searchParams.get("detail")).toBe("3s");
    }
    const prep = await click(`${personal}-prep`);
    expect((await choose(prep, "Practice a drill", me, "1.3s")).text).toContain(
      "3 skaters",
    );
    expect((await state()).plan?.people).toBe(1);
  });
  it("binds the goalie's own drill and near-post response independently and omits opponents on practice ice", async () => {
    await seed();
    await db((sql) => {
      film(sql);
      sql.exec(`DELETE FROM hone_reads WHERE metric='support';
        UPDATE hone_reads SET metric='hold' WHERE metric='touch';
        UPDATE hone_reads SET metric='scout3' WHERE metric='scout1';
        UPDATE hone_numbers SET goalie=1 WHERE number=1;
        UPDATE game_film SET report=json_set(report,'$.role','goalie') WHERE person_id='p0'`);
    });
    await build("1s");
    const review = await click(`${personal}-report`);
    for (const page of [
      review,
      await click(`tm:me:${team}:film`, me, undefined, 0),
    ]) {
      expect(page.text).toContain("1:40 in net");
      expect(page.text).not.toMatch(/2 shifts|0:50 average|0:51 longest/);
    }
    expect(
      review.control("Practice a drill").options?.map((o) => o.value),
    ).toEqual(["44.2g"]);
    const exercise = "Practice a drill";
    for (const kind of ["game", "playoff", "practice", "scrimmage"]) {
      await db((sql) => {
        sql.exec("UPDATE games SET kind=? WHERE id='upcoming'", kind);
      });
      const prep = await click(`${personal}-prep`);
      const bench = await click(`${staff}-prep`, captain);
      if (kind === "practice" || kind === "scrimmage") {
        for (const page of [prep, bench]) {
          expect(page.text).not.toContain("Near-post looks");
          expect(page.has("Scouting")).toBe(false);
        }
        continue;
      }
      expect(prep.text).toContain("Seal the near post");
      expect(prep.control(exercise).options?.map((o) => o.value)).toEqual([
        "44.2g",
        "7.3g",
      ]);
      const net = await choose(prep, exercise, me, "7.3g");
      expect(net.text).toContain("Post to angle");
      expect(net.url("Open it").searchParams.get("detail")).toBe("3g");
      const scout = await click(bench.id("Scouting"), alternate);
      for (const page of [bench, scout]) {
        expect(page.control(exercise).options?.map((o) => o.value)).toEqual(
          expect.arrayContaining(["34.2s", "7.3g"]),
        );
      }
    }
    expect(outbound).not.toHaveBeenCalled();
  });
  it("keeps a full scouting report and distinct head-to-head setups in a single menu", async () => {
    await seed();
    await db((sql) => {
      film(sql);
      sql.exec("DELETE FROM hone_reads");
      for (const key of [
        "scout1",
        "scout2",
        "scout3",
        "scout4",
        "scout5",
        "scout6",
        "scout8",
        "scout10",
        "scout13",
        "scout15",
        "press2",
        "change",
        "onTime",
      ])
        sql.exec(
          "INSERT INTO hone_reads(clip,side,metric,observed,confidence,at) VALUES('shared-example',?,?,1,0.9,75)",
          key.startsWith("scout") ? "away" : "home",
          key,
        );
    });
    const page = await click(`${staff}-scout`, captain);
    const options =
      page.control("Practice a drill").options?.map((o) => o.value) ?? [];
    expect(page.text).not.toContain("…");
    expect(page.text).toContain("Lines");
    expect(new Set(options).size).toBe(options.length);
    expect(options).toEqual(
      expect.arrayContaining(["1.2s", "1.3s", "7.3g", "35.1s", "38.2s"]),
    );
    const findings = page.control("Pick a finding").options ?? [];
    expect(findings).toHaveLength(10);
    for (const { value } of findings) {
      const chosen = await choose(page, "Pick a finding", alternate, value);
      const topic = topics[value as keyof typeof topics];
      expect(chosen.text).toContain(`**Counter**: ${topic.action}`);
      expect(chosen.text).not.toContain("…");
      expect(chosen.url("Full scouting").searchParams.get("detail")).toBe(
        `${wolves}.${value}`,
      );
      expect(
        new Set(
          chosen.control("Practice a drill").options?.map((o) => o.value),
        ),
      ).toEqual(new Set(options));
    }
  });
  it("links an attributed finding to a drill and authenticated review, then disputes only that person's identity", async () => {
    await seed();
    await db(film);
    const home = await click(personal);
    const clip = await click(home.id("Reviews"), me, undefined, 0);
    const review = await gameNotes(clip);
    expect(clip.type).toBe(7);
    expect(review.text).toContain("My cue");
    expect(review.text).toContain("Wall receptions");
    expect(review.text).toContain("0 of 1");
    expect(JSON.stringify(review.data)).not.toMatch(
      /Private partner cue|Shots on target|private-marker|private-source/,
    );
    const selected = await choose(review, "Pick a finding", me, "support");
    expect(selected.text).toContain("Outlet support");
    expect(selected.text).toContain("1 of 1");
    const url = review.url("Full review");
    expect(internalPath(url)).toBe("/apps/player/hone");
    expect(url.searchParams.get("game")).toBe("past");
    expect(url.searchParams.get("section")).toBe("review");
    expect(url.searchParams.get("team")).toBe(team);
    expect(url.searchParams.has("sig")).toBe(true);
    const drill = await choose(review, "Practice a drill", me, "2.2s");
    expect(drill.has("Add to my plan")).toBe(true);
    const confirm = await click(review.id("Not my number"));
    expect(confirm.text).toContain("Official results stay");
    const submit = confirm.id("Remove it");
    expect((await click(submit, peer)).text).toContain("Review changed");
    const request = press(submit);
    expect((await handle(request)).text).toContain("Removed from your reviews");
    await handle(request);
    expect((await click(home.id("Reviews"))).text).toContain("No reviews yet");
    expect((await click(home.id("Reviews"), peer)).text).toContain(
      "Private partner cue",
    );
    await db((sql) => {
      expect(
        sql
          .exec(
            "SELECT person_id,disputed FROM hone_numbers ORDER BY person_id",
          )
          .toArray(),
      ).toEqual([
        { person_id: "p0", disputed: 1 },
        { person_id: "p1", disputed: 0 },
      ]);
      expect(
        sql
          .exec(
            "SELECT subject FROM team_audit WHERE subject='film-correction'",
          )
          .toArray(),
      ).toHaveLength(1);
      expect(
        sql
          .exec("SELECT goals_for,goals_against FROM games WHERE id='past'")
          .one(),
      ).toMatchObject({ goals_for: 4, goals_against: 3 });
    });
    expect(outbound).not.toHaveBeenCalled();
  });
  it("opens the same review without exposing an imported chart outside the app", async () => {
    await seed();
    const chart = "https://skyblue-hockey.pages.dev/2029-12-31/1/";
    await db((sql) => {
      film(sql);
      sql.exec(`INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,kind,source,status,created_at,updated_at)
      SELECT 'previous',team_id,starts_at-86400,ends_at-86400,time_zone,'2029-12-31',local_time,'Lakers','scrimmage',source,status,0,0 FROM games WHERE id='past'`);
      sql.exec(
        `INSERT INTO game_film(game_id,person_id,report) SELECT 'previous',person_id,json_set(report,'$.url',?) FROM game_film WHERE game_id='past' AND person_id='p0'`,
        chart,
      );
    });
    const latest = await click(`tm:me:${team}:film`, me, undefined, 0);
    expect(latest.has("Shift chart")).toBe(false);
    const old = await click(latest.id("Older review"), me, undefined, 0);
    expect(old.has("Shift chart")).toBe(false);
    const review = await gameNotes(await click(old.id("Reviews")));
    expect(review.text).toContain("Lakers");
    expect(review.has("Shift chart")).toBe(false);
    expect(review.has("Watch replay")).toBe(false);
    expect(review.url("Full review").searchParams.get("game")).toBe("previous");
    const recent = await gameNotes(await choose(review, "Pick a game"));
    expect(recent.has("Shift chart")).toBe(false);
    expect(recent.url("Full review").searchParams.get("game")).toBe("past");
  });
  it("abstains on a stale review after evidence replacement, team or server switch and loss of rank", async () => {
    await seed();
    await db(film);
    const review = await click(`${personal}-report`);
    const confirm = await click(review.id("Not my number"));
    const submit = confirm.id("Remove it");
    await db((sql) => {
      sql.exec("UPDATE hone_reads SET observed=1 WHERE metric='touch'");
    });
    expect((await click(submit)).text).toContain("Review changed");
    await db((sql) => {
      sql.exec("UPDATE team_hone SET enabled=0");
    });
    expect((await click(submit)).text).toContain("Review unavailable");
    expect((await click(personal)).has("Reviews")).toBe(false);
    expect((await click(personal)).has("Privacy")).toBe(false);
    await db((sql) => {
      sql.exec("UPDATE team_hone SET enabled=1");
      sql.exec("INSERT INTO server_hone(id,enabled) VALUES (1,0)");
    });
    expect((await click(`${personal}-report`)).text).toContain(
      "Review unavailable",
    );
    await db((sql) => {
      sql.exec("UPDATE server_hone SET enabled=1");
    });
    expect((await click(submit, actor(userId, []))).text).toContain(
      "Training unavailable",
    );
    await db((sql) => {
      expect(
        sql.exec("SELECT 1 FROM hone_numbers WHERE disputed=1").toArray(),
      ).toEqual([]);
      expect(sql.exec("SELECT 1 FROM game_film").toArray()).toHaveLength(2);
    });
  });
  it("keeps staff scouting and bench cues separate from personal film and rechecks both ranks", async () => {
    await seed();
    await db(film);
    const page = await click(staff, captain);
    expect(page.id("Who’s in")).toBe("tm:game:upcoming:manage");
    const prep = await click(page.id("Bench cues"), alternate);
    expect(prep.text).toContain("Wide entries");
    expect(prep.text).toContain(
      "Match the carrier’s speed. Keep them outside.",
    );
    expect(prep.text).toContain("If your partner falls behind");
    const scout = await click(page.id("Scouting"), captain);
    expect(scout.text).toContain("Wolves");
    expect(scout.text).toContain("1 of 1");
    expect(internalPath(scout.url("Full scouting"))).toBe(
      "/apps/gameday/team/hone",
    );
    expect(scout.url("Full scouting").searchParams.get("section")).toBe(
      "scouting",
    );
    const teamReport = await click(page.id("Reviews"), alternate);
    expect(teamReport.has("Not my number")).toBe(false);
    for (const screen of [page, prep, scout, teamReport])
      expect(JSON.stringify(screen.data)).not.toMatch(
        /Private partner cue|My cue|private-marker|private-source/,
      );
    expect((await click(page.id("Scouting"))).text).toContain(
      "Training unavailable",
    );
    expect((await click(`${personal}-scout`, captain)).text).toContain(
      "Scouting unavailable",
    );
    const personalPrep = await click(`${personal}-prep`);
    expect(personalPrep.text).toContain("Wall receptions");
    expect(personalPrep.text).not.toContain("Shots on target");
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_enabled=0");
    });
    expect((await click(page.id("Scouting"), captain)).text).toContain(
      "Scouting unavailable",
    );
    const ordinary = await click(staff, alternate);
    expect(ordinary.has("Scouting")).toBe(false);
    expect(ordinary.has("Group plan")).toBe(true);
    expect((await click(ordinary.id("Game prep"), captain)).text).not.toContain(
      "Wide entries",
    );
  });
  it("keeps league records available independently of video, scoped to the active season", async () => {
    await seed();
    await db((sql) => {
      games(sql);
      const provider = leagueSources()[0]?.id;
      if (!provider) throw Error("Missing league registry");
      sql.exec(
        "UPDATE games SET provider=?,league_ref='league',season_ref='season',opponent_ref='away' WHERE id='upcoming'",
        provider,
      );
      sql.exec(
        "INSERT INTO team_league_sources(team_id,source,set_by,set_at) VALUES(?,?,'test',0)",
        team,
        provider,
      );
      sql.exec(
        "INSERT INTO team_league_links(team_id,provider,league_ref,season_ref,league_team_ref,confirmed_by,confirmed_at) VALUES(?,?,'league','season','home','test',0)",
        team,
        provider,
      );
      sql.exec(
        "INSERT INTO league_teams(provider,league_ref,season_ref,league_team_ref,name,division,seen_at) VALUES(?,'league','season','away','Wolves','division',0)",
        provider,
      );
      for (const season of ["season", "old"])
        sql.exec(
          "INSERT INTO division_results(provider,league_ref,season_ref,division_ref,game_ref,home_ref,away_ref,home_score,away_score,fetched_at) VALUES(?,'league',?,'division','fixture','home','away',1,3,0)",
          provider,
          season,
        );
    });
    const ordinary = await click(`${personal}-prep`);
    expect(ordinary.text).toContain("**Our record:** 0 wins, 1 loss");
    expect(ordinary.text).toContain("**Opponent record:** 1 win, 0 losses");
    await db((sql) => {
      sql.exec("UPDATE team_league_links SET conflict='moved'");
    });
    expect((await click(`${personal}-prep`)).text).not.toContain(
      "Opponent record",
    );
  });
});

describe("strength in game prep", () => {
  it("tells a captain and keeps it from a player", async () => {
    await seed();
    await db((sql) => {
      games(sql);
      const provider = leagueSources()[0]?.id;
      if (!provider) throw Error("Missing league registry");
      sql.exec(
        "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES(?,1,1)",
        team,
      );
      sql.exec(
        "UPDATE games SET provider=?,league_ref='league',season_ref='season',opponent_ref='away' WHERE id='upcoming'",
        provider,
      );
      sql.exec(
        "INSERT INTO team_league_sources(team_id,source,set_by,set_at) VALUES(?,?,'test',0)",
        team,
        provider,
      );
      sql.exec(
        "INSERT INTO team_league_links(team_id,provider,league_ref,season_ref,league_team_ref,confirmed_by,confirmed_at) VALUES(?,?,'league','season','home','test',0)",
        team,
        provider,
      );
      seedDivision(
        sql,
        [provider, "league", "season", "division"],
        ["away", "home", "c", "d"],
      );
      sql.exec(
        "UPDATE league_teams SET name='Wolves' WHERE league_team_ref='away'",
      );
    });
    const led = await click(`${staff}-prep`, captain);
    expect(led.text).toContain("Stronger so far");
    expect(led.text).toContain("They score a lot");
    expect((await click(`${personal}-prep`)).text).not.toMatch(
      /Stronger so far|They score/,
    );
  });
});

function scrimmageReport(date: string): ScrimmageReport {
  const startsAt = parseLocalTime(`${date} 17:02`);
  return {
    date,
    startsAt,
    endsAt: startsAt + 1020,
    rink: "Rink 2",
    opponent: "Visitors",
    offensive: 41,
    video: {
      follow: { id: "test_follow", start: 83.85 },
      rink: { id: "test_rink_1", start: -2.25 },
    },
    goals: [
      { at: 40, forTeam: true },
      {
        at: 192,
        watchAt: 181.55,
        forTeam: false,
        onIce: [41, 1],
        unmatched: 1,
      },
    ],
    skaters: [41, 1].map((number) => ({
      number,
      role: "skater",
      url: `https://skyblue-hockey.pages.dev/${date}/${number}/`,
      seconds: 137,
      shifts: 3,
      longest: 54,
      shiftStarts: [0, 169, 966],
      shiftSeconds: [46, 37, 54],
      goalsFor: 1,
      goalsAgainst: 1,
      partners: [{ number: number === 1 ? 41 : 1, seconds: 137 }],
    })),
  };
}

function insertScrimmage(sql: SqlStorage, report: ScrimmageReport) {
  sql.exec(
    "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES(?,?,?)",
    team,
    report.date,
    JSON.stringify(report),
  );
}

describe("A player without Hone+", () => {
  it("reads no word of it on any tab or from any old button", async () => {
    await seed();
    await db(film);
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0");
    });
    const unnamed = (page: Page) =>
      expect(JSON.stringify(page.data)).not.toMatch(/Hone ?\+|Hone plus/i);
    for (const id of [
      personal,
      "tm:me:-:next",
      "tm:me:-:calendar",
      "tm:me:-:all",
      ...[
        "away",
        "away-resume",
        "develop",
        "coaching",
        "review",
        "focus",
        "usage",
        "scrimmages",
        "ice",
        "drills",
        "film",
      ].map((action) => `${personal}-${action}`),
    ])
      unnamed(await click(id));
    for (const value of ["drills", "film", "review", `team:${team}`])
      unnamed(await click(`${personal}-more`, me, value));
  });
});

describe("Player review positions in Discord", () => {
  it("opens skater findings for a registered goalie without switching training or saving a focus", async () => {
    await seed();
    await db((sql) => {
      film(sql);
      sql.exec(
        "INSERT INTO player_kinds VALUES('p0',?,'goalie','self','test',1)",
        team,
      );
    });
    const before = await state();
    expect(before.usual).toBe("goalie");
    expect(before.position).toBeUndefined();
    // A goalie's home is one drill, with the rest under "More training".
    const hub = await click(personal);
    expect(hub.has("Reviews")).toBe(false);
    const empty = await choose(hub, "More from Hone+", me, "coaching");
    expect(empty.text).toContain("No goalie footage reviewed");
    expect(empty.text).not.toMatch(/Wall receptions|My cue/);
    const switcher = empty.id("Skater reviews");
    expect((await click(hub.id("Skater reviews"))).text).toContain(
      "### Your first touch got away from you",
    );
    expect(switcher).toContain("-review");
    const review = await gameNotes(await click(switcher));
    expect(review.type).toBe(7);
    expect(review.text).toContain("Wall receptions");
    expect(review.text).not.toMatch(/Goalie|Private partner cue/);
    expect(review.has("Goalie reviews")).toBe(false);
    appLink(review, "Skater reviews", "/apps/player/hone", {
      section: "findings",
      detail: "skater",
    });
    const support = await choose(review, "Pick a finding", me, "support");
    expect(support.text).toContain("Outlet support");
    expect(support.url("Full review").searchParams.get("game")).toBe("past");
    expect(support.url("Full review").searchParams.get("role")).toBe("skater");
    const drill = await choose(support, "Practice a drill", me, "2.2s");
    expect(drill.url("Open it").searchParams.get("detail")).toBe("2s");
    const sample = await click(support.id("My focus"));
    expect(sample.text).toContain("Reviews");
    expect(sample.text).toContain("0:05");
    expect(sample.url("All examples").searchParams.get("role")).toBe("skater");
    expect(sample.url("Movement demo").searchParams.get("role")).toBe("skater");
    expect(sample.has("Set my focus")).toBe(false);
    expect((await click(support.id("My focus"), peer)).text).toContain(
      "Focus unavailable",
    );
    expect(
      (
        await click(
          support.id("Pick a finding").replace("skater.", "goalie."),
          me,
          "support",
        )
      ).text,
    ).toContain("Review unavailable");
    const reopened = await click(sample.id("Back to review"));
    expect((await gameNotes(reopened)).text).toContain("My cue");
    expect((await click(review.id("Training"))).text).toBe(hub.text);
    // The existing stats menu opens the same dated, attributed finding.
    const dated = await click(`${personal}-report:${keyOf("past")}`);
    expect(dated.text).toContain("My cue");
    expect(await state()).toEqual(before);
    expect((await click(staff, captain)).has("Skater reviews")).toBe(false);
    expect((await click(staff, alternate)).has("Goalie reviews")).toBe(false);
    expect(
      (await click(switcher.replace(":train-", ":group-"), captain)).text,
    ).toContain("Review unavailable");
    await db((sql) => sql.exec("UPDATE team_hone SET plus_granted=0"));
    for (const control of [switcher, support.id("My focus")]) {
      const gone = await click(control);
      expect(gone.text).toContain("unavailable");
      expect(gone.text).not.toMatch(/Wall receptions|My cue|Outlet support/);
      expect(gone.items.some((x) => x.url)).toBe(false);
    }
    expect(outbound).not.toHaveBeenCalled();
  });

  it("rechecks the wearer, version and grant before a goalie disputes a skater review", async () => {
    await seed();
    await db(film);
    const home = await choose(
      await drillsOf(await click(personal)),
      "Coaching view",
      me,
      "goalie",
    );
    const saved = await state();
    const review = await gameNotes(await click(home.id("Skater reviews")));
    const confirm = await click(review.id("Not my number"));
    expect((await gameNotes(await click(confirm.id("Keep it")))).text).toBe(
      review.text,
    );
    const stale = confirm.id("Remove it");
    expect((await click(stale, peer)).text).toContain("Review changed");
    await db((sql) =>
      sql.exec("UPDATE hone_reads SET observed=1 WHERE metric='touch'"),
    );
    expect((await click(stale)).text).toContain("Review changed");
    const updated = await gameNotes(await click(home.id("Skater reviews")));
    const submit = (await click(updated.id("Not my number"))).id("Remove it");
    await db((sql) => sql.exec("UPDATE team_hone SET plus_granted=0"));
    expect((await click(submit)).text).toContain("Review unavailable");
    await db((sql) => {
      expect(
        sql.exec("SELECT 1 FROM hone_numbers WHERE disputed=1").toArray(),
      ).toEqual([]);
      sql.exec("UPDATE team_hone SET plus_granted=1");
    });
    await evictDurableObject(workshop());
    const request = press(submit);
    expect((await handle(request)).text).toContain("Removed from your reviews");
    await handle(request);
    await db((sql) => {
      expect(
        sql
          .exec("SELECT person_id FROM hone_numbers WHERE disputed=1")
          .toArray(),
      ).toEqual([{ person_id: "p0" }]);
      expect(
        sql
          .exec("SELECT 1 FROM team_audit WHERE subject='film-correction'")
          .toArray(),
      ).toHaveLength(1);
    });
    expect(await state()).toEqual(saved);
    expect(outbound).not.toHaveBeenCalled();
  });

  it("shows only actual team findings for the other position and withdraws stale choices", async () => {
    await seed();
    await db((sql) => {
      film(sql);
      sql.exec(
        "INSERT INTO player_kinds VALUES('p2',?,'goalie','self','test',1)",
        team,
      );
    });
    expect((await click(personal, third)).has("Skater reviews")).toBe(false);
    await db((sql) => {
      sql.exec(
        "INSERT INTO hone_reads(clip,side,metric,observed,confidence,at) VALUES('shared-example','home','support',1,0.95,75)",
      );
    });
    const change = (await click(personal, third)).id("Skater reviews");
    const page = await click(change, third);
    expect(page.has("Pick a game")).toBe(false);
    expect(page.has("My shifts")).toBe(false);
    const teamReview = await click(page.id("Reviews"), third);
    const sample = await choose(teamReview, "Footage", third, keyOf("past"));
    expect(sample.text).toContain("Outlet support");
    expect(sample.text).not.toMatch(
      /My cue|Private partner cue|Wall receptions|Player 2/,
    );
    expect(sample.url("Full review").searchParams.get("role")).toBe("skater");
    await db((sql) =>
      sql.exec("DELETE FROM hone_reads WHERE clip='shared-example'"),
    );
    expect((await click(change, third)).text).toContain("Review unavailable");
    expect((await click(page.id("Reviews"), third)).text).toContain(
      "Review unavailable",
    );
    expect((await click(personal, third)).has("Skater reviews")).toBe(false);
    expect(outbound).not.toHaveBeenCalled();
  });

  it("keeps both histories separate across dates, a return and a withdrawn report", async () => {
    await seed();
    await db((sql) => {
      film(sql);
      sql.exec(`INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,kind,source,status,created_at,updated_at)
        SELECT 'net',team_id,starts_at-86400,ends_at-86400,time_zone,'2029-12-30',local_time,'Lakers','game',source,status,0,0 FROM games WHERE id='past';
        INSERT INTO game_film(game_id,person_id,report)
        SELECT 'net',person_id,json_set(report,'$.role','goalie','$.focus','Net cue') FROM game_film WHERE person_id='p0'`);
      const date = "2029-12-15";
      insertScrimmage(sql, scrimmageReport(date));
      sql.exec(
        "INSERT INTO hone_scrimmage_links VALUES(?,?,41,'p0')",
        team,
        date,
      );
    });
    const hub = await choose(
      await drillsOf(await click(personal)),
      "Coaching view",
      me,
      "skater",
    );
    const before = await state();
    const newest = await click(hub.id("Reviews"));
    const overall = await click(newest.id("All dates"));
    expect(overall.control("Pick a game").options).toHaveLength(2);
    const goalie = await click(overall.id("Goalie reviews"));
    expect(goalie.text).toContain("Net cue");
    expect(goalie.text).not.toMatch(/Scrimmage|Wall receptions|My cue/);
    expect(goalie.has("Pick a game")).toBe(false);
    expect((await filmList(goalie)).has("Scrimmages")).toBe(false);
    expect(goalie.control("Practice a drill").options?.[0]?.value).toMatch(
      /g$/,
    );
    appLink(goalie, "Goalie reviews", "/apps/player/hone", {
      section: "findings",
      detail: "goalie",
    });
    const netFocus = await click(goalie.id("My focus"));
    expect(netFocus.text).toContain("In net");
    expect(netFocus.url("Animated lesson").searchParams.get("detail")).toMatch(
      /g$/,
    );
    expect(netFocus.url("All examples").searchParams.get("role")).toBe(
      "goalie",
    );
    expect((await click(netFocus.id("Back to review"))).text).toBe(goalie.text);
    const back = await click(goalie.id("Skater reviews"));
    expect(back.text).toBe(overall.text);
    expect(await state()).toEqual(before);
    const goalieHome = await choose(
      await drillsOf(hub),
      "Coaching view",
      me,
      "goalie",
    );
    const saved = await state();
    const skating = await click(goalieHome.id("Skater reviews"));
    await evictDurableObject(workshop());
    const old = await choose(
      skating,
      "Pick a game",
      me,
      keyOf("scrimmage-2029-12-15"),
    );
    expect(old.text).toContain("Skater #41");
    expect(old.text).not.toContain("Net cue");
    appLink(old, "Shift chart", "/apps/player/hone", {
      section: "scrimmages",
      game: "2029-12-15",
      detail: "41",
    });
    const shifts = await click(old.id("My shifts"));
    expect(shifts.text).toContain("Your jersey");
    const chart = await click(shifts.id("Not my number"));
    expect(chart.text).toContain("#41");
    expect((await click(chart.id("Keep it"))).text).toBe(shifts.text);
    const recap = await click(old.id("Not my number"));
    expect((await click(recap.id("Keep it"))).text).toBe(old.text);
    expect((await click(shifts.id("Reviews"))).text).toBe(old.text);
    expect((await click(old.id("All dates"))).text).toBe(skating.text);
    expect((await click(old.id("Goalie reviews"))).text).toContain("Net cue");
    expect((await click(chart.id("Remove it"))).text).toContain(
      "Removed from your reviews",
    );
    expect((await click(recap.id("Remove it"))).text).toContain(
      "Review unavailable",
    );
    const stale = await choose(
      skating,
      "Pick a game",
      me,
      keyOf("scrimmage-2029-12-15"),
    );
    expect(stale.text).toContain("Review unavailable");
    expect(stale.has("Watch replay")).toBe(false);
    expect((await click(old.id("My shifts"))).text).toContain("unavailable");
    expect(await state()).toEqual(saved);
    expect(outbound).not.toHaveBeenCalled();
  });
});

describe("Private scrimmages in Discord", () => {
  const recent = "2024-01-14";
  const earlier = "2024-01-07";
  const dates = "Pick a scrimmage",
    jerseys = "Pick a jersey",
    goals = "Pick a goal",
    shifts = "Pick a shift";

  it("opens private replays at the exact faceoff, goal lead-in or shift in Stride and Rally", async () => {
    await seed();
    await db(film);
    expect((await filmList(await click(personal))).has("Scrimmages")).toBe(
      false,
    );
    await db((sql) => {
      insertScrimmage(sql, scrimmageReport(earlier));
      insertScrimmage(sql, scrimmageReport(recent));
    });
    for (const [scope, member, path, label] of [
      [personal, me, "/apps/player/hone", "Full review"],
      [staff, alternate, "/apps/gameday/team/hone", "Review jerseys"],
    ] as const) {
      const home = await click(scope, member);
      const archive = await click(
        (await filmList(home, member)).id("Scrimmages"),
        member,
        undefined,
        0,
      );
      expect(archive.type).toBe(4);
      expect(archive.control(dates).options?.map((o) => o.value)).toEqual([
        recent,
        earlier,
      ]);
      expect(archive.text.replaceAll("\u00a0", " ")).toContain(
        "Rink 2, 5:02 PM to 5:19 PM Pacific",
      );
      expect(archive.text).toContain(
        "41% of skater time in the offensive zone",
      );
      expect(archive.text).toContain("1 for, 1 against");
      appLink(archive, "Watch replay", path, {
        section: "scrimmages",
        game: recent,
        replay: "0",
      });
      const old = await choose(archive, dates, member, earlier);
      expect(old.type).toBe(7);
      expect(old.text).toContain("Sun Jan 7, 2024");
      expect(old.control(jerseys).options?.map((o) => o.value)).toEqual([
        "1",
        "41",
      ]);
      const first = await choose(old, goals, member);
      expect(first.text).toContain("Goal for, 1–0");
      expect(first.text).not.toContain("**On ice**");
      appLink(first, "Watch replay", path, {
        section: "scrimmages",
        game: earlier,
        replay: "40",
      });
      const against = await choose(
        old,
        goals,
        member,
        old.control(goals).options?.[1]?.value,
      );
      expect(against.text).toContain("Goal against, 1–1");
      expect(against.text).toContain("3:12 from faceoff");
      expect(against.text).toContain("**On ice**: #41, #1, 1 unidentified");
      expect(against.text).not.toMatch(/scored|assisted|Player [12]/);
      appLink(against, "Watch replay", path, {
        section: "scrimmages",
        game: earlier,
        replay: "181.55",
      });
      const faceoff = await click(against.id("Opening faceoff"), member);
      expect(faceoff.text).toBe(old.text);
      expect(faceoff.url("Watch replay").searchParams.get("replay")).toBe("0");
      const jersey = await choose(faceoff, jerseys, member, "41");
      expect(jersey.text).toContain("Skater #41");
      expect(jersey.text).toContain("2:17 on ice, 3 shifts");
      expect(jersey.text).toContain("Goals while on ice");
      expect(jersey.text).toContain("Shift 1, 0:00 from faceoff");
      const shifted = await choose(
        jersey,
        shifts,
        member,
        jersey.control(shifts).options?.[1]?.value,
      );
      expect(shifted.text).toContain("Shift 2, 2:49 from faceoff");
      expect(shifted.text).toContain("0:37 on ice");
      appLink(shifted, "Watch replay", path, {
        section: "scrimmages",
        game: earlier,
        detail: "41",
        replay: "169",
      });
      appLink(shifted, label, path, {
        section: "scrimmages",
        game: earlier,
        detail: "41",
      });
      expect(JSON.stringify(shifted.data)).not.toMatch(
        /Player [12]|My cue|Private partner|personId|scrimmage-link|Goalie/,
      );
      const back = await click(shifted.id("Back to scrimmage"), member);
      expect(back.text).toBe(old.text);
      const training = await click(
        back.id(scope === staff ? "Group ice" : "Training"),
        member,
      );
      expect(training.text).toBe(home.text);
    }
    expect(
      await db((sql) =>
        sql.exec("SELECT * FROM hone_scrimmage_links").toArray(),
      ),
    ).toEqual([]);
    expect(outbound).not.toHaveBeenCalled();
  });

  it("identifies only the confirmed date for staff and the wearer, even across eviction and a change of rank", async () => {
    await seed();
    await db((sql) => {
      film(sql);
      for (const date of [earlier, recent])
        insertScrimmage(sql, scrimmageReport(date));
      sql.exec(
        "INSERT INTO hone_scrimmage_links(team_id,local_date,number,person_id) VALUES(?,?,1,'p1')",
        team,
        recent,
      );
    });
    const mine = await click(`${personal}-scrimmages`);
    const unlinked = await choose(mine, jerseys, me, "1");
    // The roster says #1 for p0, but this session confirms p1.
    expect(JSON.stringify(unlinked.data)).not.toMatch(
      /Player [12]|Your jersey|Confirmed for|Review jerseys|personId/,
    );
    const own = await choose(mine, jerseys, peer, "1");
    expect(own.text).toContain("Your jersey");
    const recap = await click(`${personal}-report`, peer);
    const date = recap
      .control("Pick a game")
      .options?.find((o) => o.label === "Scrimmage");
    if (!date) throw Error("Missing confirmed scrimmage");
    const archived = await choose(recap, "Pick a game", peer, date.value);
    const jersey = { section: "scrimmages", game: recent, detail: "1" };
    appLink(archived, "Shift chart", "/apps/player/hone", jersey);
    appLink(archived, "Watch replay", "/apps/player/hone", {
      ...jersey,
      replay: "0",
    });
    const group = await click(`${staff}-scrimmages`, captain);
    const linked = await choose(group, jerseys, alternate, "1");
    expect(linked.text).toContain("Confirmed for Player 2");
    expect(JSON.stringify(linked.data)).not.toMatch(
      /"p1"|scrimmage-link|personId|version|Player 1/,
    );
    const old = await choose(linked, "Compare dates", captain, earlier);
    expect(old.text).not.toContain("Confirmed for");
    expect(old.url("Review jerseys").searchParams.get("game")).toBe(earlier);
    expect(old.url("Review jerseys").searchParams.get("detail")).toBe("1");
    await evictDurableObject(workshop());
    for (const member of [me, actor(userId, [role], "8"), actor(userId, [])]) {
      const refused = await choose(linked, shifts, member);
      expect(refused.text).toContain("Training unavailable");
      expect(refused.items.some((item) => item.url)).toBe(false);
    }
    expect((await choose(linked, shifts, alternate)).text).toContain(
      "Confirmed for Player 2",
    );
    await db((sql) => {
      sql.exec("DELETE FROM hone_scrimmage_links");
    });
    expect((await choose(linked, shifts, captain)).text).not.toContain(
      "Player 2",
    );
    expect((await choose(own, shifts, peer)).text).not.toContain("Your jersey");
    const withdrawn = await choose(archived, "Pick a game", peer, date.value);
    expect(withdrawn.text).toContain("Review unavailable");
    expect(withdrawn.has("Watch replay")).toBe(false);
    expect(withdrawn.has("Shift chart")).toBe(false);
    expect(outbound).not.toHaveBeenCalled();
  });

  it("rechecks the archive, grant and all switches on every retained control", async () => {
    await seed();
    await db((sql) => {
      film(sql);
      for (const date of [earlier, recent])
        insertScrimmage(sql, scrimmageReport(date));
      sql.exec(
        "INSERT INTO team_players(team_id,person_id,added_by,added_at) VALUES('other','p0','test',0)",
      );
      sql.exec(
        "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('other',1,0)",
      );
      sql.exec(
        "INSERT INTO hone_scrimmages(team_id,local_date,report) SELECT 'other',local_date,report FROM hone_scrimmages",
      );
    });
    const hub = await click(personal);
    const list = await filmList(hub);
    const archive = await click(list.id("Scrimmages"));
    const jersey = await choose(archive, jerseys);
    const goal = await choose(archive, goals);
    const group = await click(`${staff}-scrimmages`, captain);
    const request = press(
      jersey.id(shifts),
      me,
      jersey.control(shifts).options?.[0]?.value,
    );
    expect((await handle(request)).has("Watch replay")).toBe(true);
    const refused = (page: Page) => {
      expect(page.text).toContain("Scrimmage unavailable");
      expect(JSON.stringify(page.data)).not.toMatch(
        /youtube|hockey\.pages|Rink 2|Player [12]|section=scrimmages/,
      );
    };
    expect(
      (await filmList(await click("tm:me:other:train"))).has("Scrimmages"),
    ).toBe(false);
    refused(await click(archive.id(jerseys).replace(team, "other"), me, "1"));
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0 WHERE team_id=?", team);
    });
    await evictDurableObject(workshop());
    refused(await handle(request));
    refused(await click(list.id("Scrimmages")));
    refused(await choose(archive, dates));
    refused(await choose(archive, goals));
    refused(await choose(group, jerseys, captain));
    refused(await choose(jersey, "Compare dates"));
    refused(await click(goal.id("Opening faceoff")));
    refused(await click(jersey.id("Back to scrimmage")));
    for (const change of [
      "UPDATE team_hone SET plus_granted=1,plus_enabled=0 WHERE team_id=?",
      "UPDATE team_hone SET plus_enabled=1,enabled=0 WHERE team_id=?",
    ]) {
      await db((sql) => {
        sql.exec(change, team);
      });
      refused(await choose(jersey, shifts));
      expect(
        (await filmList(await click(staff, captain), captain)).has(
          "Scrimmages",
        ),
      ).toBe(false);
    }
    await db((sql) => {
      sql.exec("UPDATE team_hone SET enabled=1");
      sql.exec("INSERT INTO server_hone(id,enabled) VALUES(1,0)");
    });
    refused(await choose(archive, jerseys));
    await db((sql) => {
      sql.exec("UPDATE server_hone SET enabled=1");
      sql.exec("DELETE FROM hone_scrimmages WHERE local_date=?", recent);
    });
    refused(await choose(archive, jerseys));
    const remaining = await click((await filmList(hub)).id("Scrimmages"));
    expect(remaining.text).toContain("Sun Jan 7, 2024");
    expect(remaining.has(dates)).toBe(false);
    expect(outbound).not.toHaveBeenCalled();
  });

  it("pages jerseys, shifts and goals without truncating jersey zero or redirecting stale events", async () => {
    await seed();
    const report = scrimmageReport(recent);
    const template = report.skaters[0];
    if (!template) throw Error("Missing test skater");
    report.skaters = Array.from({ length: 26 }, (_, number) => ({
      ...template,
      number,
      url: "",
      partners: [],
      seconds: 520,
      shifts: 26,
      longest: 20,
      shiftStarts: Array.from({ length: 26 }, (_, i) => i * 40),
      shiftSeconds: Array(26).fill(20),
    }));
    report.goals = Array.from({ length: 26 }, (_, i) => ({
      at: i * 40 + 5,
      forTeam: i % 2 === 0,
    }));
    await db((sql) => {
      film(sql);
      insertScrimmage(sql, report);
    });
    const archive = await click(`${personal}-scrimmages`);
    const late = await click(archive.id("Later goals"));
    expect(late.text).toContain("Goal against, 13–13");
    expect(late.url("Watch replay").searchParams.get("replay")).toBe("1005");
    expect((await click(late.id("Earlier goals"))).text).toContain(
      "Goal for, 1–0",
    );
    const high = await click(archive.id("Higher numbers"));
    expect(high.text).toContain("Skater #25");
    const zero = await click(high.id("Lower numbers"));
    expect(zero.url("Full review").searchParams.get("detail")).toBe("0");
    appLink(zero, "Watch replay", "/apps/player/hone", {
      section: "scrimmages",
      game: recent,
      detail: "0",
      replay: "0",
    });
    const last = await click(zero.id("Later shifts"));
    expect(last.text).toContain("Shift 26, 16:40 from faceoff");
    expect(last.url("Watch replay").searchParams.get("replay")).toBe("1000");
    expect((await click(last.id("Earlier shifts"))).text).toContain(
      "Shift 1, 0:00",
    );
    await db((sql) => {
      sql.exec(`UPDATE hone_scrimmages SET report=json_set(report,
        '$.skaters[0].shiftStarts[25]',999,'$.goals[25].at',1004)`);
    });
    for (const id of [zero.id("Later shifts"), archive.id("Later goals")]) {
      expect((await click(id)).text).toContain("Scrimmage unavailable");
    }
    expect(outbound).not.toHaveBeenCalled();
  });

  it("keeps all six dates distinct without player links or a league game", async () => {
    await seed();
    const days = [
      "2024-03-10",
      "2024-03-03",
      "2024-02-25",
      "2024-02-18",
      "2024-02-11",
      "2024-02-04",
    ];
    await db((sql) => {
      sql.exec(
        "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES(?,1,1)",
        team,
      );
      for (const date of days) insertScrimmage(sql, scrimmageReport(date));
    });
    for (const [scope, member, path] of [
      [personal, me, "/apps/player/hone"],
      [staff, captain, "/apps/gameday/team/hone"],
    ] as const) {
      const home = await click(scope, member);
      expect((await filmList(home, member)).has("All film")).toBe(false);
      const archive = await click(
        (await filmList(home, member)).id("Scrimmages"),
        member,
      );
      expect(archive.control(dates).options?.map((o) => o.value)).toEqual(days);
      for (const game of days) {
        const selected = await choose(archive, dates, member, game);
        appLink(selected, "Watch replay", path, {
          section: "scrimmages",
          game,
          replay: "0",
        });
        const shot = await choose(selected, goals, member);
        appLink(shot, "Watch replay", path, {
          section: "scrimmages",
          game,
          replay: "40",
        });
      }
    }
    expect(outbound).not.toHaveBeenCalled();
  });

  it("keeps a zero lead-in and omits jumps outside the recorded interval", async () => {
    await seed();
    await db((sql) => {
      film(sql);
      const report = scrimmageReport(recent);
      report.goals = [
        { at: 5, forTeam: true, watchAt: 0 },
        { at: 10, forTeam: false, watchAt: -1 },
        { at: 1020, forTeam: true },
      ];
      insertScrimmage(sql, report);
    });
    const page = await click(`${personal}-scrimmages`);
    const first = await choose(page, goals);
    expect(first.text).toContain("0:05 from faceoff");
    expect(first.url("Watch replay").searchParams.get("replay")).toBe("0");
    for (const { value } of page.control(goals).options?.slice(1) ?? []) {
      const outside = await choose(page, goals, me, value);
      expect(outside.has("Watch replay")).toBe(false);
      expect(outside.has("Opening faceoff")).toBe(true);
    }
    expect(outbound).not.toHaveBeenCalled();
  });

  it("ignores every legacy camera and chart and refuses malformed selectors", async () => {
    await seed();
    await db((sql) => {
      film(sql);
      const report = scrimmageReport(recent);
      report.video.follow.id = "bad&list=xx";
      report.video.rink.id = "bad.invalid";
      report.goals = [];
      for (const p of report.skaters) {
        p.url =
          p.number === 1
            ? p.url.replace(recent, earlier)
            : "https://bad.invalid/path";
        p.goalsFor = p.goalsAgainst = 0;
      }
      insertScrimmage(sql, report);
    });
    const archive = await click(`${personal}-scrimmages`);
    expect(archive.has(goals)).toBe(false);
    for (const page of [
      archive,
      await choose(archive, jerseys),
      await choose(archive, jerseys, me, "41"),
    ]) {
      expect(page.has("Watch replay")).toBe(true);
      expect(JSON.stringify(page.data)).not.toMatch(
        /youtube|bad\.invalid|Shift chart|camera|hockey\.pages/,
      );
    }
    for (const value of [
      undefined,
      "01",
      "-1",
      "1.0",
      "2",
      "https://bad.invalid/",
    ]) {
      const rejected = await click(archive.id(jerseys), me, value);
      expect(rejected.text).toContain("Scrimmage unavailable");
      expect(rejected.has("Full review")).toBe(false);
      expect(rejected.has("Watch replay")).toBe(false);
    }
    expect(outbound).not.toHaveBeenCalled();
  });
});
describe("Skills, coaching and TrainAway in private messages", () => {
  it("keeps the private coaching view and a useful plan before the first recording", async () => {
    await seed();
    await db((sql) =>
      sql.exec(
        "INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES(?,1,1,1)",
        team,
      ),
    );
    const home = await drillsOf(await click(personal));
    expect(home.control("Coaching view").options?.map((o) => o.label)).toEqual([
      "Skaters",
      "Goalies",
    ]);
    expect(
      (await choose(home, "Drills and my plan", me, "develop")).text,
    ).toContain("Change before you are tired");
    const net = await choose(
      await drillsOf(home),
      "Coaching view",
      me,
      "goalie",
    );
    expect(net.text).toContain("No ice on your calendar");
    expect(net.has("Practice sessions")).toBe(false);
    const skills = await choose(
      await drillsOf(net),
      "Drills and my plan",
      me,
      "goalies",
    );
    expect(skills.control("Goalie sessions").options).toHaveLength(21);
    expect(net.has("Upload goalie clip")).toBe(false);
    const away = await choose(net, "More from Hone+", me, "away");
    expect(away.text).toContain("goalies");
    // "Find an exercise" stands first.
    expect(away.control("Open one").options).toHaveLength(22);
    const plan = await choose(
      await drillsOf(net),
      "Drills and my plan",
      me,
      "develop",
    );
    for (const line of ["**Next:** ", "**On ice:** ", "**Off the ice:** "])
      expect(plan.text).toContain(line);
    expect(plan.has("Upload goalie clip")).toBe(false);
    const posts = await choose(plan, "Stream", me, "g-posts");
    // It builds on a step not done yet, so the list says so before it starts.
    const ahead = await choose(posts, "Pick a step", me, "g-short-side");
    const next = await click(ahead.id("Start here"));
    expect(next.text).toContain("**Next:** ");
    const drills = await click(next.id("All drills"));
    expect(
      drills.control("Practice a drill").options?.map((o) => o.label),
    ).toContain(summaries[55]?.title);
    await evictDurableObject(workshop());
    const restored = await click(personal);
    expect(
      (
        await choose(
          await drillsOf(restored),
          "Drills and my plan",
          me,
          "develop",
        )
      ).text,
    ).toContain("Short-side seal");
    await choose(await drillsOf(restored), "Coaching view", me, "skater");
    expect((await state()).position).toBe("skater");
    expect((await state(peer)).position).toBeUndefined();
    expect((await state()).goals).toEqual({ goalie: "g-short-side" });
    const group = await click(staff, captain);
    expect(group.has("Coaching view")).toBe(false);
    expect(group.has("Upload goalie clip")).toBe(false);
    expect(
      (await choose(await drillsOf(home), "Coaching view", me, "goalie")).text,
    ).toContain("changed");
    const skater = await click(personal);
    expect(
      (
        await choose(
          await drillsOf(skater),
          "Drills and my plan",
          me,
          "develop",
        )
      ).text,
    ).toContain("Change before you are tired");
    expect(skater.has("Goalie sessions")).toBe(false);
  });
  // Each select is a self-contained journey. Open every entry through that
  // select so a later page cannot accidentally reuse the first page's ID.
  it.each([
    ["OnIce", "Pick a skill"],
    ["OnIce", "Skills 21 to 40"],
    ["Goalies", "Pick a skill"],
    ["Goalies", "Skills 21 to 40"],
    ["Goalies", "Skills 41 to 42"],
  ] as const)(
    "opens every %s drill setup from %s without a team grant",
    async (title, label) => {
      await seed();
      const home = await click(personal);
      expect(home.has("TrainAway")).toBe(false);
      const p = await choose(
        home,
        "More training",
        me,
        title === "OnIce" ? "skills" : "goalies",
      );
      expect(p.has("TrainAway")).toBe(false);
      if (title === "Goalies") {
        expect(p.control("Goalie sessions").options).toHaveLength(21);
        expect(
          p.control("Goalie sessions").options?.[0]?.description,
        ).toContain("No shots");
      }
      const suffix = title === "Goalies" ? "g" : "s";
      const library = await click(p.id("All drills"));
      const drills = drillMenus(library).flatMap((m) => m.options ?? []);
      expect(drills.length).toBeGreaterThan(0);
      expect(
        drills
          .filter((o) => o.label !== "More drills")
          .every((o) => o.value.endsWith(suffix)),
      ).toBe(true);
      const entries = p.control(label).options ?? [];
      expect(entries).toHaveLength(label === "Skills 41 to 42" ? 2 : 20);
      for (const o of entries) {
        const path = await choose(p, label, me, o.value);
        expect(path.text).toContain(o.label);
        const first = await choose(path, "Practice a drill");
        expect((await click(first.id("Back"))).text).toBe(path.text);
        expect(path.id("Back")).toMatch(
          new RegExp(`train-${title === "OnIce" ? "skills" : "goalies"}$`),
        );
        expect(p.id("Back")).toBe(personal);
        expect(first.url("Open it").searchParams.get("detail")).toMatch(
          title === "OnIce" ? /s$/ : /g$/,
        );
        if (title === "Goalies") {
          const need = await choose(first, "More on this drill", me, "need");
          expect(need.text).toMatch(/no shots|slow feeds|low shots/i);
        }
      }
      expect((await click(`${personal}-away:skater`)).text).toContain(
        "unavailable",
      );
    },
  );
  it("keeps team, skater and goalie reports separate after every selection", async () => {
    await seed();
    await db((sql) => film(sql));
    const privateOnly = await click((await click(personal)).id("What to do"));
    expect(privateOnly.text).toContain("My game");
    expect(privateOnly.has("Pick a report")).toBe(false);
    await db((sql) => {
      sql.exec(
        "INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires) VALUES ('team-clip',?,'team-source','rink',30,40,35,90,?)",
        filmJob,
        current() + 86400,
      );
      sql.exec(
        "INSERT INTO hone_reads(clip,side,metric,observed,confidence,at) VALUES('team-clip','home','onTime',1,0.95,35)",
      );
    });
    const personalPage = await click((await click(personal)).id("What to do"));
    expect(personalPage.text).not.toMatch(/Private partner cue|Player 2/);
    expect(
      personalPage.control("Pick a report").options?.map((o) => o.label),
    ).not.toContain("Player 2");
    const p = await click(staff, captain);
    expect(p.has("Video")).toBe(false);
    expect(
      (await filmList(p)).url("All film").searchParams.get("section"),
    ).toBe("watch");
    const teamPage = await click(p.id("What to do"), captain);
    const menu = teamPage.control("Pick a report").options;
    const player = menu?.find((o) => o.label.includes("Player 2"));
    expect(player).toBeDefined();
    const selected = await choose(
      teamPage,
      "Pick a report",
      captain,
      player?.value,
    );
    expect(selected.text).toContain("Player 2");
    const date = selected.control("Footage").options?.[1];
    const game = await choose(selected, "Footage", captain, date?.value);
    expect(game.text).toContain("Wolves");
    expect(
      (await click(selected.id("Footage"), me, date?.value)).text,
    ).toContain("Training unavailable");
    const net = await click(`${personal}-coaching:g`);
    expect(net.text).toContain("No goalie footage reviewed");
    expect(net.has("Skater reviews")).toBe(false);
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0");
    });
    expect(
      (await click(selected.id("Footage"), captain, date?.value)).text,
    ).toContain("Review unavailable");
  });
  async function trainingPage(role: "skater" | "goalie") {
    await seed();
    await db((sql) => {
      sql.exec(
        "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES(?,1,1)",
        team,
      );
    });
    const skater = await click((await click(personal)).id("TrainAway"));
    return role === "skater" ? skater : menu(skater, "Goalie workouts");
  }
  it.each(["skater", "goalie"] as const)(
    "opens every %s workout and returns from its exercise",
    async (role) => {
      const page = await trainingPage(role);
      expect(page.text).toContain(`workouts for ${role}s`);
      expect(page.id("Back")).toBe(personal);
      const workouts = (page.control("Open one").options ?? []).filter((o) =>
        o.value.startsWith("away-show:"),
      );
      expect(workouts).toHaveLength(role === "skater" ? 14 : 20);
      for (const o of workouts) {
        expect(o.description).toContain("minutes");
        const plan = await choose(page, "Open one", me, o.value);
        expect(plan.id("Back")).toBe(`${personal}-away:${role}`);
        const how = plan.control("More on this workout").options?.[0];
        const move = await choose(plan, "More on this workout", me, how?.value);
        expect((await click(move.id("Back"))).text).toBe(plan.text);
      }
    },
  );
  it.each([
    ["skater", 0, 58],
    ["skater", 1, 58],
    ["skater", 2, 58],
    ["goalie", 0, 70],
    ["goalie", 1, 70],
    ["goalie", 2, 70],
  ] as const)(
    "keeps the %s movement demo and cue together on page %i",
    async (role, at, total) => {
      let page = await menu(await trainingPage(role), `All ${role} exercises`);
      expect(page.text).toContain(`${total} exercises for ${role}s`);
      for (let n = 0; n < at; n++) page = await click(page.id("Next page"));
      const options = (page.control("Open an exercise").options ?? []).filter(
        (o) => !o.value.startsWith("away-search:"),
      );
      expect(options).toHaveLength(Math.min(23, total - at * 23));
      for (const x of options) {
        const r = await choose(page, "Open an exercise", me, x.value);
        expect(r.text).toContain(x.label);
        const watch = r
          .control("More on this exercise")
          .options?.find((o) => o.label === "What to watch for");
        const cue = await choose(r, "More on this exercise", me, watch?.value);
        expect(cue.text).toContain("Form check");
        expect(r.id("Back")).toBe(`${personal}-away-moves:${role}.${at}`);
        const url = r.url("Movement demo");
        expect(x.value).toContain(`:${url.searchParams.get("detail")}_`);
        expect(url.searchParams.get("section")).toBe("away");
        expect(url.searchParams.get("team")).toBe(team);
        expect(url.searchParams.get("role")).toBe(role);
      }
    },
  );
  it("filters by gear and keeps saved exercises private across both views", async () => {
    await seed();
    await db((sql) => film(sql));
    const skater = await click((await click(personal)).id("TrainAway"));
    const keeper = await menu(skater, "Goalie workouts");
    const search = await choose(skater, "Open one", me, "away-search:skater");
    const matches = await form(search, {
      query: "squat",
      place: "Home",
      equipment: "None",
      level: "Beginner",
      muscle: "Quads",
    });
    const x = await choose(
      matches,
      "Open an exercise",
      me,
      "away-show:squat_moves.skater.0",
    );
    const saved = await opened(x, "More on this exercise", "Save");
    const unsave = () =>
      saved
        .control("More on this exercise")
        .options?.find((o) => o.value.includes("save"))?.label;
    expect(unsave()).toBe("Unsave");
    expect((await state(peer)).strength).toBeUndefined();
    expect((await menu(skater, "Saved exercises")).text).toContain(
      "1 saved exercise",
    );
    expect((await menu(keeper, "Saved exercises")).text).toContain(
      "1 saved exercise",
    );
    const gone = await opened(saved, "More on this exercise", "Unsave");
    expect(
      gone
        .control("More on this exercise")
        .options?.find((o) => o.value.includes("save"))?.label,
    ).toBe("Save");
  });
  it("connects all TrainAway skills to the same on-ice role and filters both workout lists", async () => {
    await seed();
    await db((sql) => film(sql));
    const page = await click(`${personal}-away:skater`);
    // The skills stand on their role's exercise list.
    const skaters = await menu(page, "All skater exercises");
    const goalies = await menu(
      await menu(page, "Goalie workouts"),
      "All goalie exercises",
    );
    const skills = [skaters, goalies].flatMap((list) =>
      (list.control("Pick a skill").options ?? []).map((option) => ({
        list,
        option,
      })),
    );
    expect(skills).toHaveLength(13);
    for (const { list, option } of skills) {
      const skill = await choose(list, "Pick a skill", me, option.value);
      const first = await choose(
        skill,
        "Open an exercise",
        me,
        skill.control("Open an exercise").options?.[0]?.value,
      );
      expect((await click(first.id("Back"))).text).toBe(skill.text);
      const ice = await click(skill.id("On the ice"));
      const steps = ice.control("Practice a drill").options ?? [];
      expect(steps.length).toBeGreaterThan(0);
      for (const step of steps)
        expect(step.value).toMatch(
          option.description?.startsWith("Goalie") ? /g$/ : /s$/,
        );
    }
    const filtered = await form(await menu(page, "Find workouts"), {
      place: "Home",
      equipment: "None",
      level: "Beginner",
      intensity: "Low",
    });
    const options = (filtered.control("Open a workout").options ?? []).filter(
      (o) => !o.value.startsWith("away-search:"),
    );
    expect(options.length).toBeGreaterThan(1);
    for (const option of options)
      expect(option.description).toContain("no gear");
    expect((await state()).strength).toBeUndefined();
  });
  it("confirms replacement and keeps private, ordered workouts across edits and duplicate presses", async () => {
    await seed();
    await db((sql) => film(sql));
    const page = await click(`${personal}-away:skater`);
    const workout = await choose(
      page,
      "Open one",
      me,
      "away-show:steady-start",
    );
    const planPage = `${personal}-away-plan`;
    expect((await click(planPage)).text).toContain("No exercises");
    const first = await click(workout.id("Add to my plan"));
    const change = await click(first.id("Change"));
    const pickIn = (view: Page, action: string, id: string) => {
      const found = view
        .control("Change the plan")
        .options?.find(
          (o) =>
            o.value.startsWith(`away-${action}:`) && o.value.endsWith(`.${id}`),
        );
      return choose(view, "Change the plan", me, found?.value);
    };
    const next = await pickIn(change, "earlier", "calf-raise");
    expect((await state()).strength?.plan?.[0]).toBe("calf-raise");
    expect((await pickIn(change, "remove", "squat")).text).toContain(
      "plan changed",
    );
    const restored = await pickIn(
      await click(next.id("Change")),
      "earlier",
      "squat",
    );
    const removed = await pickIn(
      await click(restored.id("Change")),
      "remove",
      "bridge",
    );
    expect(removed.text).not.toContain("Glute bridge");
    const exercise = await click(`${personal}-away-show:wall-sit`);
    expect(exercise.has("More on this exercise")).toBe(true);
    const add = press(exercise.id("Add to my plan"));
    await Promise.all([handle(add), handle(add)]);
    const ids = ["squat", "calf-raise", "dead-bug", "wall-sit"] as const;
    expect((await state()).strength?.plan).toEqual(ids);
    const plan = await click(planPage);
    const active = await click(plan.id("Start"));
    expect(active.text).toContain("set 1 of");
    const goalie = await choose(
      await menu(page, "Goalie workouts"),
      "Open one",
      me,
      "away-show:set-position",
    );
    const confirm = await click(goalie.id("Add to my plan"));
    expect(confirm.text).toContain("Replace your off-ice plan?");
    await click(confirm.id("Keep my plan"));
    expect((await state()).strength?.plan).toEqual(ids);
    await click(confirm.id("Replace it"));
    expect((await state()).strength?.plan).not.toEqual(ids);
    expect((await state()).strength?.active?.key).toBe(planKey(ids));
    expect((await state(peer)).strength).toBeUndefined();
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_enabled=0");
    });
    expect((await click(planPage)).text).toContain("unavailable");
  });
  it("starts empty, logs actual sets, saves a routine and repeats only completed work", async () => {
    await seed();
    await db((sql) => film(sql));
    const root = await click(`${personal}-away:skater`);
    const empty = await menu(root, "Start an empty workout");
    expect(empty.text).toContain("No exercises yet");
    const emptyAgain = await click(
      (await click(personal)).id("Resume workout"),
    );
    const add = await click(emptyAgain.id("Add exercise"));
    const active = await choose(
      add,
      "Exercises for skaters, 1 to 25",
      me,
      "squat",
    );
    const renamed = await form(
      await also(await click(active.id("Pause")), "Edit workout"),
      {
        name: "After work",
        note: "Light effort",
      },
    );
    const edit = await also(renamed, "Edit 1. Bodyweight squat");
    const exerciseAlso = async (page: Page, label: string) =>
      opened(page, "Change this exercise", label);
    const more = await exerciseAlso(edit, "Add a set");
    expect(
      more
        .control("Change this exercise")
        .options?.filter((o) => /^Set \d/.test(o.label)),
    ).toHaveLength(3);
    const cfg = await form(await exerciseAlso(more, "Rest and notes"), {
      rest: "45",
      note: "Slow",
    });
    const run = await click(cfg.id("Back"));
    const saved = await form(await also(run, "Save as a routine"), {
      name: "My squats",
    });
    const option = await choose(saved, "Pick a routine");
    expect(option.text).toContain("My squats");
    const stopped = await click(option.id("Go on"));
    const pending = await click(stopped.id("Go on"));
    const done = await form(await click(pending.id("Change this set")), {
      count: "9",
      weight: "12.5",
      kind: "Warm-up",
      status: "Done",
    });
    expect(done.text).toContain("Set 2 of 3");
    const paused = await click(done.id("Pause"));
    expect(paused.text).toContain("stopped at");
    expect(paused.has("Set done")).toBe(false);
    const resumed = await click(paused.id("Go on"));
    const stoppedAgain = await click(resumed.id("Pause"));
    const finished = await click(stoppedAgain.id("Log it"));
    expect(finished.text).toContain("After work, 1 of");
    expect(finished.text).toContain("is logged");
    const log = await click(finished.id("Workout log"));
    const entry = await choose(log, "Open one");
    expect(entry.text).toContain("12.5 lb × 9 reps");
    expect(entry.text).toContain("After work");
    const again = await click(entry.id("Do it again"));
    expect(again.text).toContain("set 1 of 1");
    expect(again.text).toContain("Warm-up");
    const halted = await click(again.id("Pause"));
    await click((await also(halted, "End without logging")).id("End workout"));
    const item = await choose(
      await menu(root, "My routines"),
      "Pick a routine",
    );
    const started = await click(item.id("Start"));
    expect(started.text).toContain("set 1 of 3");
    expect((await state(peer)).strength).toBeUndefined();
  });
  it("builds a private goalie workout on demand and preserves the selected focus", async () => {
    await seed();
    await db((sql) => film(sql));
    const root = await click(`${personal}-away:goalie`);
    const preview = await form(
      await choose(root, "Open one", me, "away-build:"),
      {
        place: "Goalie, home",
        time: "15 min",
        gear: "No equipment",
        level: "Beginner",
        intensity: "Moderate",
      },
    );
    const focus = await choose(preview, "Hockey skill", me, "1");
    expect((await state()).strength).toBeUndefined();
    const launched = await click(focus.id("Start"));
    expect(launched.text).toContain("set 1 of");
    expect((await state()).strength?.active?.sheet?.name).toBe(
      preview.control("Hockey skill").options?.[1]?.label,
    );
  });
  const beginWorkout = async () => {
    await seed();
    await db((sql) => film(sql));
    const skater = await click(`${personal}-away:skater`);
    const workout = await choose(
      skater,
      "Open one",
      me,
      "away-show:steady-start",
    );
    return click(workout.id("Start"));
  };
  it("counts a set once when its old button is pressed again", async () => {
    const begin = await beginWorkout();
    await click(begin.id("Set done"));
    const again = await click(begin.id("Set done"));
    expect(again.text).toContain("Your workout changed");
    expect(again.has("Go on")).toBe(true);
    expect((await state()).strength?.active?.done).toBe(1);
  });
  it("reaches the next set with one press after a rest has run out", async () => {
    const begin = await beginWorkout();
    const rest = await click(begin.id("Set done"));
    vi.setSystemTime(Date.now() + 3_600_000);
    try {
      for (const button of ["Skip the rest", "15 seconds more"])
        expect((await click(rest.id(button))).text).toContain("set 2 of 2");
      expect((await state()).strength?.active?.done).toBe(1);
      await click(rest.id("Set done"));
      expect((await state()).strength?.active?.done).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
  it("keeps where an exercise was opened when it is saved", async () => {
    await seed();
    await db((sql) => film(sql));
    const workout = await choose(
      await click(`${personal}-away:skater`),
      "Open one",
      me,
      "away-show:steady-start",
    );
    const exercise = await choose(workout, "More on this workout");
    const saved = await opened(exercise, "More on this exercise", "Save");
    expect((await click(saved.id("Back"))).text).toBe(workout.text);
  });
  it("keeps Undo on a set whose rest has run out", async () => {
    const begin = await beginWorkout();
    const rest = await click(begin.id("Set done"));
    vi.setSystemTime(Date.now() + 3_600_000);
    try {
      const set = await click(rest.id("Skip the rest"));
      await click(set.id("Undo"));
      expect((await state()).strength?.active?.done).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
  it("undoes a set on a paused workout", async () => {
    const begin = await beginWorkout();
    const rest = await click(begin.id("Set done"));
    const paused = await click(rest.id("Pause"));
    await click(paused.id("Undo"));
    const run = (await state()).strength?.active;
    expect([run?.done, run?.paused !== undefined]).toEqual([0, true]);
  });
  it("picks a workout up again after a day", async () => {
    const begin = await beginWorkout();
    await click(begin.id("Set done"));
    vi.setSystemTime(Date.now() + 86_400_000);
    try {
      await evictDurableObject(workshop());
      const home = await click(personal);
      const resume = await click(home.id("Resume workout"));
      expect(resume.text).toContain("set 2 of 2");
      const rest = await click(resume.id("Set done"));
      expect(rest.text).not.toContain("set 2 of 2");
      expect((await state()).strength?.active?.done).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
  it("checks a set once, resumes after restart and confirms removal and early exit", async () => {
    await seed();
    await db((sql) => film(sql));
    const skater = await click(`${personal}-away:skater`);
    const workout = await choose(
      skater,
      "Open one",
      me,
      "away-show:steady-start",
    );
    const begin = await click(workout.id("Start"));
    const first = press(begin.id("Set done"));
    await Promise.all([handle(first), handle(first)]);
    expect((await state()).strength?.active?.done).toBe(1);
    await evictDurableObject(workshop());
    const resume = await click((await click(personal)).id("Resume workout"));
    expect(resume.text).toContain("Set 2 of 2");
    const held = await click(resume.id("Pause"));
    const undone = await click(held.id("Undo"));
    expect(undone.text).toContain("Done:** 0 of 8 sets");
    const undo = await click(undone.id("Go on"));
    expect(undo.text).toContain("set 1 of 2");
    const end = await also(
      await click(undo.id("Pause")),
      "End without logging",
    );
    expect(end.text).toContain("End First strides without logging?");
    await click(end.id("End workout"));
    expect((await state()).strength).toEqual({ saved: [], log: [] });
    const exercise = await click(`${personal}-away-show:squat`);
    const firstSet = await click(exercise.id("Start"));
    const finalSet = await click(firstSet.id("Set done"));
    const last = await click(finalSet.id("Skip the rest"));
    const done = await click(last.id("Finish workout"));
    expect(done.text).toContain("Bodyweight squat, done in");
    const log = await click(done.id("Workout log"));
    const entry = await choose(log, "Open one");
    const remove = await click(entry.id("Remove from log"));
    expect((await state()).strength?.log).toHaveLength(1);
    expect((await click(remove.id("Remove"))).text).toContain(
      "No sessions logged",
    );
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_enabled=0");
    });
    expect((await click(last.id("Finish workout"))).text).toContain(
      "TrainAway Training unavailable",
    );
    expect((await state()).strength).toBeUndefined();
  });
});
