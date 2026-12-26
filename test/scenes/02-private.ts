import { env } from "cloudflare:workers";
import type { AskLedger } from "../../src/ask-ledger";
import { asked } from "./01-asks";
import type { Bench } from "./bench";
import { stored } from "./bench";
import {
  answers,
  barnOwls,
  changed,
  club,
  crests,
  game,
  lineup,
  positions,
  season,
  sheets,
  subSpot,
} from "./club";
import type { Scene } from "./scene";

// The club's own posts go out first, so the reply is the newest message.
const next = async (b: Bench) => {
  await b.alarm();
  await b.command("next", [], "Moreau");
  // A reminder can land behind the reply; the reply is what gets pressed.
  const reply = b.out.findLastIndex((o) => o.private && o.reader === "Moreau");
  b.out.push(...b.out.splice(reply, 1));
};
const calendar = async (b: Bench) => {
  await b.alarm();
  return b.command("calendar", [], "Moreau");
};
const wed = "2026-12-16T12:12";
const others = answers({
  Hollander: "in",
  Germaine: "in",
  Jonesy: "in",
  Dolo: "in",
  Goldberg: "in",
  Dunlop: "maybe",
});
const moveTo = (at: string) => (b: Bench) =>
  b.inServer((_, sql) => {
    sql.exec(
      "UPDATE games SET previous_starts_at = starts_at, starts_at = unixepoch(?), ends_at = unixepoch(?) + 4500, moved_at = ? WHERE id = 'northshore'",
      at,
      at,
      Math.floor(Date.now() / 1000),
    );
  });

/** The hour of the asked game, said yes to on another server. */
const elsewhere = async (b: Bench) => {
  const hour = await b.inServer((_, sql) =>
    sql
      .exec<{ discord_id: string; starts_at: number; ends_at: number }>(
        "SELECT p.discord_id, g.starts_at, g.ends_at FROM profiles p, games g WHERE p.person_id = 'Gaffney' AND g.id = 'northshore'",
      )
      .one(),
  );
  const ledgers =
    env.ASK_LEDGERS as unknown as DurableObjectNamespace<AskLedger>;
  await ledgers
    .getByName(hour.discord_id)
    .claim("other", hour.starts_at, hour.ends_at);
};
const sub = asked("Gaffney", "goalie");

const scenes: Scene[] = [
  {
    page: "02",
    title: "Another club, the same evening",
    ...stored(sub, async (b) => b.out.findLast((o) => o.reader === "Gaffney")),
  },
  {
    page: "02",
    title: "A yes settles the evening",
    ...stored(sub, async (b) => {
      await elsewhere(b);
      return b.press("I'm in", "Gaffney");
    }),
  },
  {
    page: "02",
    title: "The nearest thing, with its answer",
    ...stored(club(wed, game(), others), next),
  },
  {
    page: "02",
    title: "In, and the next one is dealt",
    ...stored(
      club(
        wed,
        game(),
        game({
          id: "foghawks",
          at: "2026-12-23T21:00",
          opponent: "Fog Hawks",
          rink: "Rink 1",
        }),
        others,
      ),
      async (b) => {
        await next(b);
        await b.press("In", "Moreau");
        const reply = b.out.findLast((o) => o.private && o.reader === "Moreau");
        return reply && [reply];
      },
    ),
  },
  {
    page: "02",
    title: "Nothing left: your own ticket",
    ...stored(
      club(
        wed,
        // A rink with a guide, so the ticket offers it.
        game({ rink: "Iceplex, Rink 2" }),
        answers({ Moreau: "in" }),
        positions,
        lineup(),
        crests,
      ),
      next,
    ),
  },
  {
    page: "02",
    title: "Under way",
    ...stored(
      club("2026-12-17T21:45", game(), answers({ Moreau: "in" }), lineup()),
      next,
    ),
  },
  {
    page: "02",
    title: "Back after two weeks",
    ...stored(club(wed, season), next),
  },
  {
    page: "02",
    title: "In for all 4",
    ...stored(club(wed, season), async (b) => {
      await next(b);
      return b.press("In for all 4", "Moreau");
    }),
  },
  {
    page: "02",
    title: "Pick the games",
    ...stored(club(wed, season), async (b) => {
      await next(b);
      return b.press("Pick the games", "Moreau");
    }),
  },
  {
    page: "02",
    title: "Two clubs, one night",
    ...stored(
      club(
        wed,
        barnOwls,
        game({
          id: "foghawks",
          at: "2026-12-23T21:00",
          opponent: "Fog Hawks",
          rink: "Rink 1",
        }),
        game({
          id: "barn",
          at: "2026-12-23T21:15",
          opponent: "Wolves",
          rink: "Rink 2",
          team: "barn-owls",
        }),
      ),
      next,
    ),
  },
  {
    page: "02",
    title: "Something moved",
    ...stored(club(wed, game(), answers({ Moreau: "in" })), async (b) => {
      await moveTo("2026-12-18T06:15:00Z")(b);
      return next(b);
    }),
  },
  { page: "02", title: "No games", ...stored(club(wed), next) },
  {
    page: "02",
    title: "In Next, like a game",
    ...stored(
      club(
        "2026-12-27T18:00",
        game({
          id: "practice",
          at: "2026-12-29T20:15",
          opponent: "",
          rink: "Rink 1",
          kind: "practice",
        }),
        answers(
          {
            Hollander: "in",
            Germaine: "in",
            Conway: "in",
            Dolo: "in",
            Shoresy: "in",
            Goldberg: "in",
            Jonesy: "maybe",
          },
          "practice",
        ),
      ),
      next,
    ),
  },
  {
    page: "02",
    title: "Your weeks, all clubs",
    ...stored(
      club(
        wed,
        barnOwls,
        season,
        game({
          id: "barn",
          at: "2026-12-23T21:15",
          opponent: "Wolves",
          rink: "Rink 2",
          team: "barn-owls",
        }),
        subSpot,
        answers({ Moreau: "in" }),
        lineup(),
        answers({ Moreau: "maybe" }, "practice"),
      ),
      calendar,
    ),
  },
  {
    page: "02",
    title: "One night of it",
    ...stored(
      club(
        wed,
        season,
        answers(
          { Hollander: "in", Germaine: "in", Moreau: "maybe" },
          "practice",
        ),
      ),
      async (b) => {
        await calendar(b);
        return b.press("tm:me:-:night", "Moreau", ["practice"]);
      },
    ),
  },
  {
    page: "02",
    title: "Time away",
    ...stored(club(wed, season, answers({ Moreau: "in" })), async (b) => {
      await calendar(b);
      return b.press("Time away", "Moreau");
    }),
  },
  {
    page: "02",
    title: "A day nobody can read",
    ...stored(club(wed, season), async (b) => {
      await calendar(b);
      await b.press("Time away", "Moreau");
      return b.submit({ from: "Dec 32", to: "Jan 3" }, "Moreau");
    }),
  },
  {
    page: "02",
    title: "Away is saved",
    ...stored(club(wed, season, answers({ Moreau: "in" })), async (b) => {
      await calendar(b);
      await b.press("Time away", "Moreau");
      return b.submit({ from: "Dec 27", to: "Jan 3" }, "Moreau");
    }),
  },
  {
    page: "02",
    title: "One list, and the two used last",
    ...stored(club(wed, season, positions, lineup(), sheets, changed), (b) =>
      b.command("everything", [], "Moreau"),
    ),
  },
  {
    page: "02",
    title: "What changed",
    ...stored(
      club(wed, season, positions, lineup(), sheets, changed),
      async (b) => {
        await b.command("everything", [], "Moreau");
        return b.press("tm:me:-:open-view", "Moreau", ["changed"]);
      },
    ),
  },
];
export default scenes;
