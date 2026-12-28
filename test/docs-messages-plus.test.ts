import { env, runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import type { Message } from "../src/protocol";
import { ICE_OWLS, player } from "../src/review/cast";
import { topics } from "../src/team/coaching/topics";
import { teamModule } from "../src/team/module";
import { setOverride } from "../src/team/ranks";
import examples from "../web/docs/discord-examples-plus.json";
import {
  guildId,
  interaction,
  nextId,
  shown,
  userId,
  workshop,
} from "./helpers";
import { guideMessage } from "./helpers/guide-message";
import { iceNow, icePolicy, iceSchedule } from "./hone-ice-fixture";
import { partsOf } from "./message-aggregate";
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

// The samples of the unlisted Hone+ pages, from what the bot really sends.
// A file of their own: no listed page reads it.

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => expect(outbound).not.toHaveBeenCalled());

const me = userId,
  captain = nextId();
const skater = player(ICE_OWLS, "Dunlop");
const skipper = player(ICE_OWLS, "Hollander");
const data: Record<string, ReturnType<typeof guideMessage>> = {};
const db = <T>(fn: (sql: SqlStorage, storage: DurableObjectStorage) => T) =>
  runInDurableObject(workshop(), (_, ctx) => fn(ctx.storage.sql, ctx.storage));

async function seed(now: number) {
  vi.setSystemTime(now);
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (instance) => {
    Object.assign(instance, { env: { ...env, ...icePolicy() } });
  });
  await db((sql) => {
    seedTeam(sql, "t");
    sql.exec("UPDATE teams SET name='Ice Owls' WHERE id='t'");
    for (const [person, who] of [
      ["t-a", skater],
      ["t-b", skipper],
    ] as const)
      sql.exec(
        "UPDATE people SET name=?,number=? WHERE id=?",
        who.name,
        who.number,
        person,
      );
    for (const [id, person] of [
      [me, "t-a"],
      [captain, "t-b"],
    ])
      sql.exec(
        "INSERT INTO profiles(discord_id,person_id,roles) VALUES(?,?,'[]')",
        id,
        person,
      );
    setOverride(
      sql,
      { administrator: true },
      "t",
      "t-b",
      "captain",
      "test",
      undefined,
      { captainRoleId: "", alternateRoleId: "" },
    );
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1)",
    );
  });
}

async function press(custom_id: string, id = me, value?: string) {
  const response = (await shown(
    await workshop().handle(
      interaction({
        type: 3,
        member: {
          user: { id, username: "Skater" },
          roles: [],
          permissions: "0",
        },
        message: { id: nextId(), flags: 64 },
        data: {
          custom_id,
          values: value === undefined ? undefined : [value],
        },
      }),
    ),
  )) as { data: Message };
  const { controls } = partsOf(response.data);
  const items = controls as {
    label?: string;
    placeholder?: string;
    custom_id?: string;
    options?: { label: string; value: string; description?: string }[];
  }[];
  const get = (name: string) => {
    const found = items.find((n) => n.label === name || n.placeholder === name);
    if (!found)
      throw Error(`Missing ${name} in ${JSON.stringify(response.data)}`);
    return found;
  };
  return {
    message: response.data,
    items,
    id: (name: string) => String(get(name).custom_id),
    options: (name: string) => get(name).options ?? [],
  };
}
function keep(name: string, message: Message) {
  const sample = guideMessage(message, Math.floor(Date.now() / 1000));
  data[name] = sample;
}

it("Training, a review, a focus and the group", async () => {
  await seed(Date.UTC(2030, 0, 15, 20));
  await db((sql) => {
    seedGame(sql, "t", "past", 1, {});
    seedGame(sql, "t", "next", -1, {});
    sql.exec("UPDATE games SET status='scheduled' WHERE id='next'");
    sql.exec(
      `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,
      home_ref,away_ref,home_name,away_name,our_side,request,quote,active)
      SELECT 'job-'||id,team_id,id,id,'own',kind,'staff','complete',ends_at,ends_at,starts_at,ends_at,
      team_id,json_array('name','wolves'),'Ice Owls','Wolves','home','{}','{}',1 FROM games WHERE id='past'`,
    );
    sql.exec(
      "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES('job-past',?,'t-a',0)",
      Number(skater.number),
    );
    for (const [at, metric, observed] of [
      [5, "touch", 0],
      [15, "touch", 1],
      [25, "touch", 0],
      [45, "support", 1],
      [55, "support", 0],
    ] as const) {
      const id = `internal-${at}`;
      sql.exec(
        `INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires)
        VALUES(?,'job-past',?,'rink',?,?,?,95,?)`,
        id,
        id,
        at - 2,
        at + 2,
        at,
        Date.now() / 1000 + 864000,
      );
      sql.exec(
        "INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at) VALUES(?,'home',?,?,0.95,?,?)",
        id,
        metric,
        observed,
        Number(skater.number),
        at,
      );
    }
  });
  const training = await press("tm:me:t:train");
  keep("plusTraining", training.message);
  const review = await press("tm:me:t:train-review");
  keep("plusReview", review.message);
  const focus = await press("tm:me:t:train-focus");
  const choice = focus
    .options("Pick a focus")
    .find((o) => o.label === topics.support.name);
  expect.assert(choice);
  const picked = await press(focus.id("Pick a focus"), me, choice.value);
  keep("plusFocus", picked.message);
  const group = await press("tm:me:t:group", captain);
  keep("plusGroup", group.message);
});

it("an open ice request", async () => {
  await seed(iceNow * 1000);
  await db((_, storage) => iceSchedule({ storage }));
  const list = await press("tm:me:t:train-ice");
  const session = list.options("Pick a session")[0];
  expect.assert(session);
  const picked = await press(list.id("Pick a session"), me, session.value);
  const request = await press(picked.id("Review request"));
  keep("plusIce", request.message);
});
it("matches the file the Hone+ pages read", async () => {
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
    "../web/docs/discord-examples-plus.json",
  );
});
