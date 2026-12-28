import { runInDurableObject } from "cloudflare:test";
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
import { emptyUsage } from "../src/team/coaching/budget-pricing";
import { clipNoticeReady, DAILY_TO } from "../src/team/coaching/clip-sends";
import { saveEvidence } from "../src/team/coaching/evidence";
import { withdraw } from "../src/team/coaching/jobs";
import { coachingPanel } from "../src/team/coaching/service";
import type { NumberLink, ReviewedClip } from "../src/team/coaching/video-api";
import { removeTeamGames } from "../src/team/games";
import { setMessages } from "../src/team/message";
import { teamModule } from "../src/team/module";
import { interaction, workshop } from "./helpers";
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

const now = Date.UTC(2030, 0, 15, 20) / 1000;
const rival = JSON.stringify(["p", "l", "s", "wolves"]);
const captainRole = "100000000000000039";
const teamRole = "100000000000000038";
const ids = {
  "t-a": "200000000000000001",
  "t-b": "200000000000000002",
  "t-c": "200000000000000003",
  "t-d": "200000000000000004",
};
type Person = keyof typeof ids;
const run = <T>(fn: (storage: DurableObjectStorage, sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.transactionSync(() => fn(state.storage, state.storage.sql)),
  );

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

function job(
  sql: SqlStorage,
  game: string,
  links: NumberLink[] = [
    { personId: "t-a", number: 0, goalie: false },
    { personId: "t-b", number: 8, goalie: false },
    { personId: "t-c", number: 31, goalie: true },
  ],
  id = "video",
) {
  const numbers = links.map(({ number, goalie, color }) => ({
    number,
    goalie,
    color,
  }));
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,
       starts_at,ends_at,home_ref,away_ref,home_name,away_name,our_side,request,quote)
     SELECT ?4,team_id,id,id,'own',kind,'captain','running',?1,?1,
       starts_at,ends_at,'t',?2,'Our team',opponent,'home',?5,'{}' FROM games WHERE id=?3`,
    now,
    rival,
    game,
    id,
    JSON.stringify({ assignment: { numbers } }),
  );
  for (const link of links)
    sql.exec(
      "INSERT INTO hone_numbers(job,person_id,number,goalie,color) VALUES(?,?,?,?,?)",
      id,
      link.personId,
      link.number,
      Number(link.goalie),
      link.color ?? 0,
    );
}

function deliver(sql: SqlStorage) {
  const clips: ReviewedClip[] = [0, 8, 8].map((number, i) => {
    const start = 10 * i;
    const read = {
      at: start + 4,
      observed: true,
      confidence: 0.99,
      sideConfidence: 0.99,
    };
    return {
      id: `clip-${i}`,
      start,
      end: start + 8,
      at: read.at,
      score: 90,
      angle: "rink",
      reads: [
        {
          ...read,
          metric: "touch",
          side: "home",
          number,
          numberConfidence: 0.99,
          ...(i === 1 && { unit: [0, 8] }),
        },
        ...(i === 2
          ? []
          : [{ ...read, metric: "scout0" as const, side: "away" as const }]),
      ],
      ...(i === 0 && {
        samples: [
          {
            start: 2,
            end: 3,
            control: "home" as const,
            number,
            visible: [number],
          },
        ],
      }),
    };
  });
  saveEvidence(
    sql,
    {
      job: "video",
      maxClips: 3,
      seconds: 3600,
      skatersOnly: false,
      side: "home",
    },
    {
      clips,
      reviewed: clips.length,
      usage: emptyUsage(),
      coverage: {
        complete: false,
        mode: "clips",
        seconds: 30,
        sampledFrames: 150,
        intervals: [{ start: 0, end: 30 }],
      },
    },
    now,
  );
  sql.exec("UPDATE hone_jobs SET state='complete',active=1 WHERE id='video'");
}

beforeEach(() =>
  run((storage, sql) => {
    storage.kv.put("guild-id", "300000000000000000");
    storage.kv.put("settings", {
      ...storage.kv.get<object>("settings"),
      captainRoleId: captainRole,
    });
    seedTeam(sql, "t");
    seedGame(sql, "t", "old", 1, {});
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1)",
    );
    sql.exec(
      "INSERT INTO team_roles(team_id,role_id,confirmed_by,confirmed_at) VALUES('t',?,'test',0)",
      teamRole,
    );
    for (const [person, id] of Object.entries(ids))
      sql.exec(
        "INSERT INTO profiles(discord_id,person_id,roles) VALUES(?,?,?)",
        id,
        person,
        JSON.stringify([teamRole]),
      );
    sql.exec(
      "UPDATE games SET source='league',season_ref='s',opponent_ref='wolves',home=1",
    );
    job(sql, "old");
    deliver(sql);
  }),
);

const actor = (person: Person, staff: boolean) => ({
  guildId: "300000000000000000",
  teamId: "t",
  userId: ids[person],
  personId: person,
  staff,
  admin: false,
  review: false,
  readOnly: false,
  roles: [],
  rankRoles: { captainRoleId: captainRole, alternateRoleId: "" },
  now,
});
const read = (person: Person, staff = false) =>
  run((storage) => coachingPanel(storage, actor(person, staff))) as Promise<{
    cues?: { words: string; from: string; clip: string }[];
    sent?: string[];
    evidence?: {
      players: {
        id: string;
        findings: {
          key: string;
          games: { id: string; clips: { id: string }[] }[];
        }[];
      }[];
    };
  }>;
/** The key of the first clip the Captain's review gives for a player. */
async function clipOf(person: Person) {
  const view = await read("t-d", true);
  const finding = view.evidence?.players
    .find((p) => p.id === person)
    ?.findings.find((f) => f.games[0]?.clips.length);
  const game = finding?.games[0];
  if (!finding || !game?.clips[0]) throw new Error("No clip seeded.");
  return {
    player: person,
    habit: finding.key,
    game: game.id,
    clip: game.clips[0].id,
  };
}
const send = (
  body: Record<string, unknown>,
  from: Person = "t-d",
  staff = true,
  requestId: string = crypto.randomUUID(),
) =>
  run((storage) => {
    coachingPanel(storage, actor(from, staff), {
      action: "clip-send",
      requestId,
      words: "Stay wide @everyone https://example.com",
      ...body,
    });
  });
const notices = () =>
  run((_, sql) =>
    sql
      .exec<{ id: string; user_id: string; message: string }>(
        "SELECT id,user_id,message FROM notices WHERE id LIKE 'clip:%'",
      )
      .toArray(),
  );
const rows = () =>
  run((_, sql) => sql.exec("SELECT * FROM clip_sends").toArray());
/** A right drawing for the second the clip starts. */
const drawingOf = async (clip: string, x = 20) => ({
  at: await run(
    (_, sql) =>
      sql
        .exec<{ start: number }>(
          "SELECT start FROM hone_clips WHERE id=?",
          clip,
        )
        .one().start,
  ),
  on: "ice",
  shapes: [{ kind: "arrow", from: [x, 30], to: [40, 50] }],
});
const block = (owner: Person, target: Person) =>
  run((_, sql) =>
    sql.exec(
      "INSERT INTO person_blocks(id,owner,target,source,blocked_at) VALUES(?,?,?,'player',0)",
      crypto.randomUUID(),
      ids[owner],
      ids[target],
    ),
  );
const ready = () =>
  notices().then(([n]) =>
    run((_, sql) => clipNoticeReady(sql, n?.id ?? "", now * 1000)),
  );

describe("delivery of a sent clip", () => {
  it("drops the message when a block lands while the channel opens", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(now * 1000));
    await run((storage) =>
      storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } }),
    );
    await send(await clipOf("t-a"));
    const bodies: string[] = [];
    let opened = 0;
    await runInDurableObject(workshop(), async (instance, state) => {
      outbound.mockImplementation(async (url, init) => {
        if (String(url).endsWith("/users/@me/channels")) {
          opened += 1;
          state.storage.sql.exec(
            "INSERT INTO person_blocks(id,owner,target,source,blocked_at) VALUES('b',?,?,'player',0)",
            ids["t-a"],
            ids["t-d"],
          );
        } else bodies.push(String(init?.body));
        return Response.json({ id: "400000000000000000" });
      });
      await (
        instance as unknown as { deliverNotices(): Promise<void> }
      ).deliverNotices();
    });
    vi.useRealTimers();
    expect(opened).toBe(1);
    expect(bodies).toEqual([]);
  });

  it("blocks the sender from the message, only for the player it was sent to", async () => {
    await send(await clipOf("t-a"));
    const [notice] = await notices();
    const buttons = JSON.parse(notice?.message ?? "{}")
      .components.flatMap(
        (part: { components?: unknown[] }) => part.components ?? [],
      )
      .map((b: { label: string; custom_id?: string }) => [
        b.label,
        b.custom_id,
      ]);
    expect(buttons.map(([label]: string[]) => label).sort()).toEqual([
      "Block sender",
      "Report",
      "Watch clip",
    ]);
    const custom = buttons.find(
      ([label]: string[]) => label === "Block sender",
    )[1];
    const press = (who: Person) => {
      outbound.mockImplementation(async () => Response.json({ roles: [] }));
      const {
        guild_id: _g,
        member: _m,
        ...dm
      } = interaction({
        id: crypto.randomUUID(),
        type: 3,
        data: { custom_id: custom },
      });
      return workshop().handleDm({
        ...dm,
        user: { id: ids[who], username: who },
      } as never);
    };
    await run((storage) =>
      storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } }),
    );
    expect(JSON.stringify(await press("t-b"))).toContain("Clip changed");
    expect(JSON.stringify(await press("t-a"))).toContain(
      "Blocked. They can’t ask you any more",
    );
    expect(await read("t-a")).not.toHaveProperty("cues");
  });
});

describe("a clip sent to a player", () => {
  afterEach(() => expect(outbound).not.toHaveBeenCalled());

  it("shows the words to that player only, and queues one message with nothing that rings or links", async () => {
    const clip = await clipOf("t-a");
    await send(clip);
    expect((await read("t-a")).cues).toMatchObject([
      { clip: clip.clip, from: "Player t-d" },
    ]);
    for (const other of [
      await read("t-b"),
      await read("t-d", true),
      await read("t-c", true),
    ]) {
      expect(other).not.toHaveProperty("cues");
      expect(JSON.stringify(other)).not.toContain("Stay wide");
    }
    expect((await read("t-c", true)).sent).toEqual([`t-a.${clip.clip}`]);
    expect(await read("t-b")).not.toHaveProperty("sent");
    const [notice, ...more] = await notices();
    expect(more).toEqual([]);
    expect(notice?.user_id).toBe(ids["t-a"]);
    expect(notice?.message).toContain("Stay wide");
    expect(notice?.message).not.toContain("@everyone");
    expect(notice?.message).not.toContain("https://example.com");
    expect(await ready()).toBe("send");
  });

  it("sends a drawing to that player only, and nothing of it to Discord", async () => {
    const clip = await clipOf("t-a");
    const drawing = await drawingOf(clip.clip, 20.04);
    await send({ ...clip, drawing });
    expect((await read("t-a")).cues).toMatchObject([
      { drawing: { ...drawing, shapes: [{ from: [20, 30] }] } },
    ]);
    for (const other of [
      await read("t-b"),
      await read("t-d", true),
      await read("t-c", true),
    ])
      expect(JSON.stringify(other)).not.toContain('"shapes"');
    const [notice] = await notices();
    expect(notice?.message).not.toContain("shapes");
    expect(notice?.message).not.toContain("arrow");
  });

  it("has no drawing where none was sent", async () => {
    await send(await clipOf("t-a"));
    expect((await read("t-a")).cues?.[0]).not.toHaveProperty("drawing");
    expect(await rows()).toMatchObject([{ drawing: null }]);
  });

  it("sends a drawing without words, as one fact and no empty quote", async () => {
    const clip = await clipOf("t-a");
    await expect(send({ ...clip, words: "" })).rejects.toThrow(
      "Write a message",
    );
    const drawing = await drawingOf(clip.clip);
    await send({ ...clip, words: " \u200b ", drawing });
    expect((await read("t-a")).cues).toMatchObject([{ words: "", drawing }]);
    const [notice] = await notices();
    const message = JSON.parse(notice?.message ?? "{}");
    expect(message.components[1].content).toMatch(
      /^With a drawing\n<:\S+> From Player t-d/,
    );
    expect(notice?.message).not.toContain('"> ');
    expect(await ready()).toBe("send");
  });

  it("stores neither words nor drawing for a blocked send", async () => {
    const clip = await clipOf("t-a");
    await block("t-a", "t-d");
    await send({ ...clip, drawing: await drawingOf(clip.clip) });
    expect(await rows()).toMatchObject([
      { words: "", drawing: null, refused: 1 },
    ]);
    expect(await notices()).toEqual([]);
  });

  it("refuses the whole send for a wrong drawing or a player's own", async () => {
    const clip = await clipOf("t-a");
    const drawing = await drawingOf(clip.clip);
    for (const wrong of [
      { ...drawing, at: drawing.at + 1000 },
      { ...drawing, words: "go" },
      "<svg/>",
    ])
      await expect(send({ ...clip, drawing: wrong })).rejects.toThrow(
        "That drawing can’t be sent",
      );
    await expect(send({ ...clip, drawing }, "t-a", false)).rejects.toThrow(
      "Team unavailable",
    );
    expect(await rows()).toEqual([]);
    expect(await notices()).toEqual([]);
  });

  it("keeps the first drawing for a repeated press and for two sends at once", async () => {
    const clip = await clipOf("t-a");
    const first = await drawingOf(clip.clip, 20);
    const second = await drawingOf(clip.clip, 60);
    const id = "7b0c2d1e-1111-4a2b-9c3d-000000000003";
    await Promise.all([
      send({ ...clip, drawing: first }, "t-d", true, id),
      send({ ...clip, drawing: first }, "t-d", true, id),
      send({ ...clip, drawing: second }, "t-c"),
    ]);
    expect(await rows()).toHaveLength(1);
    expect(await notices()).toHaveLength(1);
    const [cue] = (await read("t-a")).cues as unknown as {
      drawing: { shapes: { from: number[] }[] };
    }[];
    expect([20, 60]).toContain(cue?.drawing.shapes[0]?.from[0]);
  });

  it("sends once for one press delivered twice and for two Captains", async () => {
    const clip = await clipOf("t-a");
    await send(clip, "t-d", true, "7b0c2d1e-1111-4a2b-9c3d-000000000001");
    await send(clip, "t-d", true, "7b0c2d1e-1111-4a2b-9c3d-000000000001");
    await send({ ...clip, words: "Another" }, "t-c");
    expect(await rows()).toHaveLength(1);
    expect(await notices()).toHaveLength(1);
  });

  it("refuses everyone and everything but a Captain's send of that player's own clip", async () => {
    const clip = await clipOf("t-a");
    await expect(send(clip, "t-d", false)).rejects.toThrow("Team unavailable");
    await expect(send(clip, "t-a")).rejects.toThrow("Clip changed");
    await expect(send({ ...clip, player: "t-b" })).rejects.toThrow(
      "Clip changed",
    );
    await expect(send({ ...clip, player: "stranger" })).rejects.toThrow(
      "Clip changed",
    );
    await expect(send({ ...clip, words: "x".repeat(301) })).rejects.toThrow(
      "300",
    );
    await expect(send({ ...clip, words: " \u200b " })).rejects.toThrow(
      "Write a message",
    );
    await run((_, sql) =>
      sql.exec("UPDATE team_hone SET plus_enabled=0, plus_granted=0"),
    );
    await expect(send(clip)).rejects.toThrow("Team unavailable");
    expect(await rows()).toEqual([]);
  });

  it("refuses a Captain who lost the role after opening the page", async () => {
    const clip = await clipOf("t-a");
    const answer = await workshop().honePanel(
      {
        id: ids["t-d"],
        name: "Player t-d",
        roles: [teamRole],
        permissions: "0",
      },
      "gameday",
      "t",
      {
        action: "clip-send",
        requestId: "7b0c2d1e-1111-4a2b-9c3d-000000000002",
        words: "Hi",
        ...clip,
      },
    );
    expect(answer).toMatchObject({ denied: true });
    expect(await rows()).toEqual([]);
  });

  it.each([
    ["t-a", "t-d"],
    ["t-d", "t-a"],
  ] as const)(
    "keeps nothing where %s blocked %s, and still reads Sent",
    async (owner, target) => {
      const clip = await clipOf("t-a");
      await block(owner, target);
      await send({ ...clip, drawing: await drawingOf(clip.clip) });
      expect(await rows()).toMatchObject([{ words: "", drawing: null }]);
      expect(await notices()).toEqual([]);
      expect(await read("t-a")).not.toHaveProperty("cues");
      expect((await read("t-d", true)).sent).toEqual([`t-a.${clip.clip}`]);
    },
  );

  it("hides the words and drops the waiting message after a later block", async () => {
    await send(await clipOf("t-a"));
    await block("t-a", "t-d");
    expect(await ready()).toBe("drop");
    expect(await read("t-a")).not.toHaveProperty("cues");
  });

  it("queues nothing with messages off and keeps the words on the review", async () => {
    await run((_, sql) => setMessages(sql, "t-a", false));
    await send(await clipOf("t-a"));
    expect(await notices()).toEqual([]);
    expect((await read("t-a")).cues).toHaveLength(1);
  });

  it("takes the words away when the clip is another player's or its number is disputed", async () => {
    await send(await clipOf("t-a"));
    await run((_, sql) =>
      sql.exec("UPDATE hone_numbers SET disputed=1 WHERE person_id='t-a'"),
    );
    expect(await read("t-a")).not.toHaveProperty("cues");
    expect(await ready()).toBe("drop");
  });

  it("limits what one player is sent in a day", async () => {
    const clip = await clipOf("t-a");
    await run((_, sql) => {
      for (let i = 0; i < DAILY_TO; i++)
        sql.exec(
          "INSERT INTO clip_sends(team_id,person_id,clip_id,id,game_id,habit,words,sender_person,refused,created_at) VALUES('t','t-a',?,?,'old','touch','x','t-c',0,?)",
          `c${i}`,
          `id${i}`,
          now,
        );
    });
    await expect(send(clip)).rejects.toThrow("Try again tomorrow");
  });

  it("takes the words and drawing out of storage when the film is withdrawn", async () => {
    const clip = await clipOf("t-a");
    await send({ ...clip, drawing: await drawingOf(clip.clip) });
    await run((_, sql) => withdraw(sql, actor("t-d", true) as never, "video"));
    expect(await rows()).toEqual([]);
    expect(await ready()).toBe("drop");
  });

  it("queues nothing for a player who left the server", async () => {
    await run((_, sql) =>
      sql.exec(
        "INSERT INTO members(id,name,left_at) VALUES(?,'x',1) ON CONFLICT(id) DO UPDATE SET left_at=1",
        ids["t-a"],
      ),
    );
    await send(await clipOf("t-a"));
    expect(await notices()).toEqual([]);
  });

  it("quotes every line of the sender's words", async () => {
    await send({ ...(await clipOf("t-a")), words: "Wide\nFrom Coach Real" });
    const [notice] = await notices();
    const message = JSON.parse(notice?.message ?? "{}");
    expect(message.components[1].content).toMatch(
      /> Wide\n> From Coach Real\n<:\S+> From Player t-d/,
    );
    expect(message.components[1].content).not.toContain("With a drawing");
  });

  it("goes with the team", async () => {
    await send(await clipOf("t-a"));
    await run((_, sql) => {
      removeTeamGames(sql, "t");
      sql.exec("DELETE FROM team_players WHERE team_id='t'");
      sql.exec("DELETE FROM teams WHERE id='t'");
    });
    expect(await rows()).toEqual([]);
  });
});
