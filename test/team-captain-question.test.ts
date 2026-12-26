/** A Captain's question: who asks, who answers, when it closes and what is left of it. */

import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import { questionPost } from "../src/team/captain/question";
import {
  forgetPersonQuestions,
  forgetTeamQuestions,
  questionPostId,
} from "../src/team/captain/question-store";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { guildId, interaction, namespace, workshop } from "./helpers";
import { fogHawks, id, WED } from "./scenes/03-captain-answers";
import { Bench, clock } from "./scenes/bench";
import { CHANNELS, club, PEOPLE, type Person } from "./scenes/club";

const ANSWERS = ["Rink grill", "Pizza", "Straight home"];

const seeded = async () => {
  const bench = new Bench();
  await bench.hold();
  await club("2026-12-21T18:20", fogHawks)(bench);
  return bench;
};

const ask = async (
  bench: Bench,
  {
    q = "Where do we eat?",
    a = ANSWERS.join("\n"),
    end = "game",
    who = "Hollander" as Person,
  } = {},
) => {
  await bench.pressDirect(id("question"), who);
  await bench.submit({ q, a, end }, who);
};

const sql = <T extends Record<string, SqlStorageValue>>(
  bench: Bench,
  query: string,
) => bench.inServer((_, db) => db.exec<T>(query).toArray());

const votes = (bench: Bench) =>
  sql<{ person_id: string; answer: number }>(
    bench,
    "SELECT person_id, answer FROM team_question_votes ORDER BY person_id",
  );
const questions = (bench: Bench) =>
  sql<{ id: string; text: string; closed_at: number | null }>(
    bench,
    "SELECT id, text, closed_at FROM team_questions",
  );
const posts = (bench: Bench) =>
  sql<{ revision: number; message_id: string | null }>(
    bench,
    "SELECT revision, message_id FROM posts WHERE kind = 'question'",
  );
const channel = (bench: Bench) =>
  bench.out.filter((x) => x.channel === CHANNELS["ice-owls"] && !x.private);
const last = (bench: Bench) => JSON.stringify(bench.out.at(-1)?.message ?? "");

/** As if this person held none of the team's roles. */
async function stripped(who: Person, act: () => Promise<unknown>) {
  const { roles } = PEOPLE[who];
  PEOPLE[who].roles = [];
  try {
    await act();
  } finally {
    PEOPLE[who].roles = roles;
  }
}

/** The question's button for this answer. */
const button = async (bench: Bench, answer: number) =>
  `tm:game:${(await questions(bench))[0]?.id}:vote:${answer}`;
const press = async (bench: Bench, answer: number, who: Person) =>
  bench.pressDirect(await button(bench, answer), who);

const posted = async (bench: Bench) => {
  await ask(bench);
  await bench.alarm();
};

async function run(test: (bench: Bench) => Promise<unknown>) {
  const bench = await seeded();
  try {
    await test(bench);
  } finally {
    for (const undo of bench.undo) undo();
  }
}

describe("a Captain's question", () => {
  it("is posted once, rings nobody whatever is typed and says who sees", () =>
    run(async (bench) => {
      await ask(bench, {
        q: "@everyone [free](https://a.co)",
        a: "@here\n<@&301> **x**",
      });
      await bench.alarm(4);
      const sent = channel(bench).filter((x) =>
        JSON.stringify(x.message ?? "").includes("a.co"),
      );
      expect(sent).toHaveLength(1);
      const message = JSON.stringify(sent[0]?.message);
      expect(sent[0]?.message?.allowed_mentions?.parse).toEqual([]);
      expect(message).not.toContain("[free](");
      expect(message).toContain("Everyone in this channel sees your answer");
      expect(message).toContain(":vote:1");
    }));

  it("keeps one answer a person: another changes it, the same takes it back", () =>
    run(async (bench) => {
      await posted(bench);
      await press(bench, 0, "Shoresy");
      await press(bench, 1, "Shoresy");
      expect(await votes(bench)).toEqual([{ person_id: "Shoresy", answer: 1 }]);
      await press(bench, 1, "Shoresy");
      expect(await votes(bench)).toEqual([]);
      await Promise.all([
        press(bench, 0, "Shoresy"),
        press(bench, 1, "Shoresy"),
        press(bench, 0, "Hitch"),
      ]);
      expect(await votes(bench)).toHaveLength(2);
      await bench.alarm();
      const message = JSON.stringify(channel(bench).at(-1)?.message);
      expect(message).toContain("**Rink grill, ");
    }));

  it("counts a press delivered twice once", () =>
    run(async (bench) => {
      await posted(bench);
      const { id: user, roles } = PEOPLE.Shoresy;
      const delivered = interaction({
        type: 3,
        channel_id: CHANNELS["ice-owls"],
        data: { custom_id: await button(bench, 2) },
        member: {
          user: { id: user, username: "Shoresy" },
          roles,
          permissions: "0",
        },
      });
      await workshop().handle(delivered);
      await workshop().handle(delivered);
      expect(await votes(bench)).toEqual([{ person_id: "Shoresy", answer: 2 }]);
    }));

  it("takes answers from the team's own people only", () =>
    run(async (bench) => {
      await posted(bench);
      await stripped("Shoresy", () => press(bench, 0, "Shoresy"));
      await bench.pressDirect("tm:game:nowhere:vote:0", "Hitch");
      expect(last(bench)).toContain("That question is gone");
      await press(bench, 7, "Hitch");
      expect(await votes(bench)).toEqual([]);
    }));

  it("is asked, closed and taken down by a Captain only", () =>
    run(async (bench) => {
      await bench.pressDirect(id("question"), "Shoresy");
      expect(bench.out.at(-1)?.form).toBeUndefined();
      await posted(bench);
      const [question] = await questions(bench);
      for (const action of ["question-close", "question-drop"])
        await bench.pressDirect(`tm:game:${question?.id}:${action}`, "Shoresy");
      expect(await questions(bench)).toMatchObject([
        { text: "Where do we eat?", closed_at: null },
      ]);
    }));

  it.each(["an archived team", "a role taken away", "a paused server"])(
    "sends nothing from a form left open over %s",
    (over) =>
      run(async (bench) => {
        await bench.pressDirect(id("question"), "Hollander");
        await bench.inServer(({ storage }, db) => {
          if (over === "a paused server")
            storage.kv.put("suspended", { at: 0 });
          else if (over === "an archived team")
            db.exec("UPDATE teams SET archived_at = 1");
        });
        const send = () =>
          bench.submit({ q: "Late?", a: "Yes\nNo", end: "me" }, "Hollander");
        if (over === "a role taken away") await stripped("Hollander", send);
        else await send().catch(() => {});
        expect(await questions(bench)).toEqual([]);
      }),
  );

  it("takes three open at once, ten a day, and 2 to 4 answers", () =>
    run(async (bench) => {
      for (const a of ["Only one", "a\nb\nc\nd\ne", "Same\nsame"])
        await ask(bench, { a });
      expect(await questions(bench)).toEqual([]);
      for (let n = 1; n <= 4; n++) await ask(bench, { q: `Question ${n}` });
      expect(await questions(bench)).toHaveLength(3);
      for (let n = 0; n < 9; n++) {
        const open = (await questions(bench)).find((q) => q.text);
        await bench.pressDirect(`tm:game:${open?.id}:question-drop`, "Dolo");
        await ask(bench, { q: `More ${n}`, who: "Dolo" });
      }
      expect(await questions(bench)).toHaveLength(10);
    }));

  it("counts one form delivered twice against the three, also at the last place", () =>
    run(async (bench) => {
      for (let n = 1; n <= 2; n++) await ask(bench, { q: `Question ${n}` });
      await bench.pressDirect(id("question"), "Hollander");
      const open = bench.out.at(-1)?.form;
      const given: Record<string, string> = {
        q: "Question 3",
        a: ANSWERS.join("\n"),
        end: "game",
      };
      const { id: user, roles } = PEOPLE.Hollander;
      const delivered = interaction({
        type: 5,
        channel_id: CHANNELS["ice-owls"],
        data: {
          custom_id: open?.custom_id,
          components: open?.components.flatMap(({ type, component }) =>
            component?.custom_id
              ? [
                  {
                    type,
                    component: {
                      type: component.type,
                      custom_id: component.custom_id,
                      ...(component.type === 4
                        ? { value: given[component.custom_id] }
                        : { values: [given[component.custom_id] ?? ""] }),
                    },
                  },
                ]
              : [],
          ),
        },
        member: {
          user: { id: user, username: "Hollander" },
          roles,
          permissions: "0",
        },
      });
      const first = await workshop().handle(delivered);
      // The repeat is answered as the first was: not as a fourth one refused.
      expect(await workshop().handle(delivered)).toEqual(first);
      expect((await questions(bench)).map(({ text }) => text)).toEqual([
        "Question 1",
        "Question 2",
        "Question 3",
      ]);
    }));

  it("closes once at puck drop, after a restart, and then refuses", () =>
    run(async (bench) => {
      await posted(bench);
      await press(bench, 1, "Shoresy");
      await bench.alarm();
      await evictDurableObject(workshop());
      await bench.hold();
      bench.at("2026-12-23T21:00");
      await bench.alarm();
      expect((await questions(bench))[0]?.closed_at).toBe(
        clock("2026-12-23T21:00"),
      );
      const result = JSON.stringify(channel(bench).at(-1)?.message);
      expect(result).toContain("### Pizza");
      expect(result).toContain("1 of 1 vote");
      expect(result).not.toContain(":vote:");
      const edited = await posts(bench);
      await press(bench, 0, "Hitch");
      expect(last(bench)).toContain("That question is closed");
      bench.at("2026-12-23T22:00");
      await bench.alarm();
      expect(await posts(bench)).toEqual(edited);
      expect(await votes(bench)).toHaveLength(1);
      bench.at("2027-03-24T12:00");
      await bench.alarm();
      expect(await questions(bench)).toEqual([]);
      expect(await votes(bench)).toEqual([]);
    }));

  it("follows a moved game, and closes with a cancelled one", () =>
    run(async (bench) => {
      await posted(bench);
      await bench.inServer((_, db) =>
        db.exec(
          "UPDATE games SET starts_at = starts_at + 86400, ends_at = ends_at + 86400 WHERE id = ?",
          WED,
        ),
      );
      bench.at("2026-12-23T21:30");
      await bench.alarm();
      expect((await questions(bench))[0]?.closed_at).toBeNull();
      await bench.inServer((_, db) =>
        db.exec("UPDATE games SET status = 'cancelled' WHERE id = ?", WED),
      );
      await bench.alarm();
      expect((await questions(bench))[0]?.closed_at).not.toBeNull();
    }));

  it("is closed or taken down by hand", () =>
    run(async (bench) => {
      await posted(bench);
      const [question] = await questions(bench);
      await bench.pressDirect(id("words"), "Hollander");
      expect(last(bench)).toContain("question-mend");
      await bench.pressDirect(
        `tm:game:${question?.id}:question-close`,
        "Hollander",
      );
      expect((await questions(bench))[0]?.closed_at).not.toBeNull();
      await bench.pressDirect(
        `tm:game:${question?.id}:question-drop`,
        "Hollander",
      );
      await bench.alarm();
      expect(await questions(bench)).toMatchObject([{ text: "" }]);
      expect(JSON.stringify(channel(bench).at(-1)?.message)).toContain(
        "Taken down",
      );
    }));

  it("draws a removed person's name out of every message, asked or answered, open or over", () =>
    run(async (bench) => {
      await ask(bench, { q: "Who drives?" });
      await ask(bench, { q: "Where to?", who: "Dolo" });
      await bench.alarm();
      const [asked, answered] = await questions(bench);
      await bench.pressDirect(`tm:game:${answered?.id}:vote:0`, "Hollander");
      await bench.pressDirect(`tm:game:${answered?.id}:vote:0`, "Hitch");
      for (const one of [asked, answered])
        await bench.pressDirect(`tm:game:${one?.id}:question-close`, "Dolo");
      await bench.alarm();
      const shown = async () =>
        JSON.stringify(
          await bench.inServer((core) =>
            [asked, answered].map((one) =>
              questionPost.render(core, {
                id: questionPostId(one?.id ?? ""),
              } as Parameters<typeof questionPost.render>[1]),
            ),
          ),
        );
      expect(await shown()).toContain("Hollander");
      const before = await posts(bench);
      await bench.inServer((_, db) => forgetPersonQuestions(db, "Hollander"));
      const after = await shown();
      expect(after).not.toContain("Hollander");
      expect(after).toContain("Hitch");
      expect((await posts(bench)).map(({ revision }) => revision)).toEqual(
        before.map(({ revision }) => revision + 1),
      );
    }));

  it("forgets a person's answers and a deleted team's questions", () =>
    run(async (bench) => {
      await posted(bench);
      await press(bench, 0, "Hollander");
      await press(bench, 0, "Hitch");
      await bench.inServer((_, db) => forgetPersonQuestions(db, "Hollander"));
      expect(await votes(bench)).toEqual([{ person_id: "Hitch", answer: 0 }]);
      expect(await sql(bench, "SELECT asked_by FROM team_questions")).toEqual([
        { asked_by: "gone" },
      ]);
      await bench.inServer((_, db) => forgetTeamQuestions(db, "ice-owls"));
      expect(await questions(bench)).toEqual([]);
      expect(await votes(bench)).toEqual([]);
    }));

  it("adds its tables to a server that already has every earlier step", () =>
    runInDurableObject(
      namespace().getByName(`${guildId}-steps`),
      (_, { storage }) => {
        const step = "team-0097-team-questions";
        runMigrations(storage, CORE_MIGRATIONS, "core");
        runMigrations(
          storage,
          TEAM_SCHEMA_MIGRATIONS.filter((one) => one.name !== step),
          "team",
        );
        runMigrations(storage, TEAM_SCHEMA_MIGRATIONS, "team");
        const tables = storage.sql
          .exec<{ name: string }>(
            "SELECT name FROM sqlite_schema WHERE name LIKE 'team_question%' AND type = 'table' ORDER BY name",
          )
          .toArray();
        expect(tables.map((t) => t.name)).toEqual([
          "team_question_votes",
          "team_questions",
        ]);
      },
    ));
});
