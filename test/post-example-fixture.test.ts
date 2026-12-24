import { runInDurableObject } from "cloudflare:test";
import { expect, it } from "vitest";
import { exampleInput, type PostExample } from "../src/post-example";
import { admin, guildId, workshop } from "./helpers";
import { Bench } from "./scenes/bench";
import {
  answers,
  club,
  crests,
  game,
  iceTimes,
  lineup,
  positions,
  sharpening,
} from "./scenes/club";
import { brokenMode } from "./team-stub";

const read = (query: Record<string, string>) =>
  runInDurableObject(workshop(), (server) =>
    server.postExample(admin, exampleInput(query), guildId),
  );

const played = club(
  "2026-12-13T17:30",
  game(),
  crests,
  answers({
    Hollander: "in",
    Germaine: "in",
    Moreau: "in",
    Shoresy: "in",
    Goldberg: "in",
    Jonesy: "maybe",
    Dunlop: "out",
  }),
);
const picked = async (bench: Bench) => {
  await played(bench);
  await positions(bench);
  await lineup()(bench);
};
const seeds: Record<string, (bench: Bench) => Promise<unknown>> = {
  // Half an hour before the week goes out: from then on its ice times are read.
  week: async (bench) => {
    await played(bench);
    await iceTimes([
      { at: "2026-12-14T12:00", left: 9 },
      { at: "2026-12-15T11:30", left: 3 },
      { at: "2026-12-16T12:15", left: 20 },
      { at: "2026-12-18T09:15", left: 0 },
    ])(bench);
  },
  card: played,
  // Two hours before the session is posted.
  session: club("2026-12-15T18:00", sharpening()),
  lineup: picked,
  reminder: picked,
  nudge: picked,
};

// What the browser checks and pictures show as the server's answer. `npm run generate:post-examples` writes it anew.
it.skipIf(brokenMode).for(Object.keys(seeds))(
  "keeps the %s post of the browser checks",
  async (example) => {
    const bench = new Bench();
    let answer: PostExample;
    try {
      await bench.hold();
      await seeds[example]?.(bench);
      answer = await read({ example });
    } finally {
      for (const undo of bench.undo) undo();
    }
    expect(answer.post).not.toBeNull();
    await expect(`${JSON.stringify(answer, null, 2)}\n`).toMatchFileSnapshot(
      `../scripts/fixtures/post-examples/${example}.json`,
    );
  },
);
