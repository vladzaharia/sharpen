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

// What the browser checks and pictures show as the server's answer. `npm run generate:post-examples` writes it anew.
it.skipIf(brokenMode)("keeps the posts of the browser checks", async () => {
  const bench = new Bench();
  const posts: Record<string, PostExample> = {};
  try {
    await bench.hold();
    // Half an hour before the week goes out: from then on its ice times are read.
    await club(
      "2026-12-13T17:30",
      game(),
      crests,
      answers({
        Kim: "in",
        Rae: "in",
        Bo: "in",
        Nik: "in",
        Dee: "in",
        Tay: "maybe",
        Sam: "out",
      }),
      iceTimes([
        { at: "2026-12-14T12:00", left: 9 },
        { at: "2026-12-15T11:30", left: 3 },
        { at: "2026-12-16T12:15", left: 20 },
        { at: "2026-12-18T09:15", left: 0 },
      ]),
    )(bench);
    posts.week = await read({ example: "week" });
    await sharpening()(bench);
    for (const example of ["card", "session"])
      posts[example] = await read({ example });
    await positions(bench);
    await lineup()(bench);
    for (const example of ["lineup", "reminder", "nudge"])
      posts[example] = await read({ example });
  } finally {
    for (const undo of bench.undo) undo();
  }
  for (const [kind, { post }] of Object.entries(posts))
    expect(post, kind).not.toBeNull();
  await expect(`${JSON.stringify(posts, null, 2)}\n`).toMatchFileSnapshot(
    "../scripts/fixtures/post-examples.json",
  );
});
