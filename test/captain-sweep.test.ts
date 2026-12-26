/** Every Captain's button, also one added later, changes nothing when somebody else presses it or sends its form. */

import { expect, it } from "vitest";
import { DUTY_HANDLERS } from "../src/team/captain/duties";
import { GAME_HANDLERS } from "../src/team/captain/games";
import { PLAYER_HANDLERS } from "../src/team/captain/players";
import { QUESTION_HANDLERS } from "../src/team/captain/question";
import { SCORE_HANDLERS } from "../src/team/captain/score";
import { WORD_HANDLERS } from "../src/team/captain/words";
import { interaction, workshop } from "./helpers";
import { fogHawks, WED } from "./scenes/03-captain-answers";
import { Bench } from "./scenes/bench";
import {
  answers,
  CHANNELS,
  club,
  game,
  PEOPLE,
  type Person,
  TEAM,
} from "./scenes/club";

const BARN_ROLE = "100000000000000303";
const CAPTAINS =
  PEOPLE.Hollander.roles.find((role) => !PEOPLE.Shoresy.roles.includes(role)) ??
  "";
/** Players answer a question too; their own tests cover it. */
const FOR_PLAYERS = "vote";
const PARTS = {
  score: SCORE_HANDLERS,
  words: WORD_HANDLERS,
  questions: QUESTION_HANDLERS,
  players: PLAYER_HANDLERS,
  duties: DUTY_HANDLERS,
  games: GAME_HANDLERS,
};
type Part = keyof typeof PARTS;
const parts = Object.keys(PARTS) as Part[];

/** What the server keeps of any press, whoever made it. */
const OF_THE_PRESS =
  /^(_cf|sqlite_|mutations$|held_forms$|replies$|pictures$|members$|member_sync_seen$)/;

const kept = (bench: Bench) =>
  bench.inServer((_, sql) =>
    Object.fromEntries(
      sql
        .exec<{ name: string }>(
          "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name",
        )
        .toArray()
        .filter(({ name }) => !OF_THE_PRESS.test(name))
        .map(({ name }) => [
          name,
          sql.exec(`SELECT * FROM "${name}"`).toArray(),
        ]),
    ),
  );

const WRITTEN = new Set([
  "text",
  "q",
  "a",
  "name",
  "jersey",
  "time",
  "rinkname",
  "goalsFor",
  "goalsAgainst",
]);
const FORM: Record<string, string> = {
  q: "Late?",
  a: "Yes\nNo",
  end: "me",
  text: "Changed by somebody else",
  ring: "team",
  keep: "up",
  name: "Reed",
  jersey: "66",
  pos: "C",
  kind: "practice",
  day: "2026-12-26",
  time: "7:15 PM",
  rinkname: "Elsewhere",
  dressed: "30",
  goalsFor: "9",
  goalsAgainst: "0",
  decidedIn: "REG",
  why: "excused",
  about: WED,
  gone: "Hitch",
  extra: "Dolo",
};

function send(
  who: Person,
  type: 3 | 5,
  custom_id: string,
  form: Record<string, string> = FORM,
) {
  const { id, roles } = PEOPLE[who];
  return workshop().handle(
    interaction({
      type,
      channel_id: CHANNELS["ice-owls"],
      data: {
        custom_id,
        ...(type === 3
          ? { values: ["Shoresy"] }
          : {
              components: Object.entries(form).map(([key, value]) => ({
                type: 18,
                component: WRITTEN.has(key)
                  ? { type: 4, custom_id: key, value }
                  : { type: 3, custom_id: key, values: [value] },
              })),
            }),
      },
      member: { user: { id, username: who }, roles, permissions: "0" },
    }),
  );
}

/** A server whose Captain has a word, a question and an added player up, and a second team with its own Captain. */
async function started() {
  const bench = new Bench();
  await bench.hold();
  await club(
    "2026-12-21T18:20",
    fogHawks,
    game({ id: "done", at: "2026-12-20T18:00", opponent: "Northshore" }),
    answers({ Shoresy: "in", Hitch: "in", Hollander: "in" }, "done"),
    answers({ Shoresy: "in", Hitch: "in", Hollander: "in" }, WED),
  )(bench);
  const barn = [CAPTAINS, BARN_ROLE];
  await bench.inServer((_, sql) => {
    sql.exec(
      "INSERT INTO teams (id, name, label_color) VALUES ('barn-owls', 'Barn Owls', '#c9a66b')",
    );
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('barn-owls', ?, 'test', 0)",
      BARN_ROLE,
    );
    sql.exec(
      "UPDATE profiles SET roles = ? WHERE person_id = 'Wu'",
      JSON.stringify(barn),
    );
  });
  const own = PEOPLE.Wu.roles;
  PEOPLE.Wu.roles = barn;
  bench.undo.push(() => {
    PEOPLE.Wu.roles = own;
  });
  for (const id of [
    `${WED}:word-send`,
    `${WED}:question-send`,
    `${TEAM}:player-add-submit:${WED}`,
  ])
    await send("Hollander", 5, `tm:game:${id}`);
  await bench.alarm();
  const ids = await bench.inServer((_, sql) => {
    const one = (query: string) =>
      sql.exec<{ id: string }>(query).toArray()[0]?.id ?? "none";
    return {
      word: one("SELECT id || '.' || version AS id FROM game_announcements"),
      question: one("SELECT id FROM team_questions"),
      player: one("SELECT id FROM people WHERE name = 'Reed'"),
    };
  });
  expect(Object.values(ids)).not.toContain("none");
  return { bench, ids };
}

/** Each action of a part on its own kind of target, as a press and as a form of one's own. */
async function pressAll(
  who: Person,
  part: Part,
  { ids }: Awaited<ReturnType<typeof started>>,
) {
  const about = { ...ABOUT, words: ids.word, players: ids.player }[part];
  const targets = { questions: [WED, ids.question], players: [TEAM] } as Record<
    Part,
    string[] | undefined
  >;
  for (const action of Object.keys(PARTS[part]).filter(
    (one) => one !== FOR_PLAYERS,
  ))
    for (const target of targets[part] ?? [WED, "done"])
      for (const id of [
        `tm:game:${target}:${action}`,
        `tm:game:${target}:${action}:${about}`,
      ])
        for (const type of [3, 5] as const)
          if (id.length <= 100) await send(who, type, id).catch(() => {});
}
const ABOUT = {
  score: "-",
  questions: "0",
  duties: "Shoresy",
  games: "Shoresy",
};

const OTHERS = [
  ["a player of the team", "Shoresy"],
  ["the Captain of another team", "Wu"],
  ["somebody without a team", "Belchior"],
] as const;

it.each(
  parts.flatMap((part) =>
    OTHERS.map(([says, who]) => [part, says, who] as const),
  ),
)("%s: changes nothing for %s", async (part, _, who) => {
  const server = await started();
  const before = await kept(server.bench);
  await pressAll(who, part, server);
  expect(await kept(server.bench)).toEqual(before);
  for (const undo of server.bench.undo) undo();
});

it.each([
  ["score", "attendance"],
  ["words", "game_announcements"],
  ["questions", "team_questions"],
  ["players", "people"],
] as const)(
  "%s: the same presses by the team's Captain write",
  async (part, table) => {
    const server = await started();
    const before = await kept(server.bench);
    await pressAll("Hollander", part, server);
    expect((await kept(server.bench))[table]).not.toEqual(before[table]);
    for (const undo of server.bench.undo) undo();
  },
);
