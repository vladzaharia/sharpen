/** A Captain's word to the team: the game's own announcement, as in Rally, and its message in the team's channel. */

import { Temporal } from "@js-temporal/polyfill";

import { dayOfDate } from "../../core/game-clock";
import { runMutation } from "../../core/ledger";
import type { Core, PostKind } from "../../core/module";
import { gameRinkPath, rinkGuideFor } from "../../core/rink-guides";
import { teamPostChannel } from "../../core/slots";
import {
  F,
  form,
  line,
  name,
  type Part,
  pick,
  press,
  row,
  text,
  view,
} from "../../discord/parts";
import { refused } from "../../discord/refusals";
import { answerTo, under } from "../../discord/views/private";
import { escapeMarkdown, webUrl } from "../../discord-layout";
import { modalValue } from "../../discord-ui";
import { InputError } from "../../errors";
import { type Message, noMentions } from "../../protocol";
import { ANNOUNCEMENT_MAX, gameAnnouncements } from "../announcements";
import { type CardGame, versus } from "../card";
import type { TeamContext, TeamHandler } from "../discord";
import { eventAction } from "../gameday-bench";
import { settingsOf } from "../posts";
import { dayClock } from "../ticket/times";
import { kept } from "./games";
import {
  allowed,
  findCardGame,
  gid,
  namesIn,
  nowSeconds,
  picked,
  show,
  when,
} from "./part";
import { openQuestions, openUntil } from "./question-store";

export const WORD_POST = "word";
const WORDS_A_DAY = 10;

/** Whom a new message rings. */
const RINGS_OF = {
  no: "team.word",
  in: "team.wordIn",
  team: "team.wordAll",
} as const;
type Heard = keyof typeof RINGS_OF;

const PAGE = 5;

const dayOf = (game: CardGame) =>
  dayOfDate(
    Temporal.Instant.fromEpochMilliseconds(game.starts_at * 1000)
      .toZonedDateTimeISO(game.time_zone)
      .toPlainDate()
      .toString(),
    null,
  );
const gameLabel = (game: CardGame) => `${dayOf(game)} ${versus(game)}`;

/** The team's games still to come, the soonest first. */
const coming = (context: TeamContext, teamId: string) =>
  context.core.storage.sql
    .exec<{ id: string }>(
      "SELECT id FROM games WHERE team_id = ? AND status = 'scheduled' AND archived_at IS NULL AND starts_at > ? ORDER BY starts_at LIMIT 10",
      teamId,
      nowSeconds(),
    )
    .toArray()
    .flatMap(({ id }) => findCardGame(context.core.storage.sql, id) ?? []);

/** Who answered In, as Discord ids, without the writer. */
const inNow = (core: Core, gameId: string, writer: string) =>
  core.storage.sql
    .exec<{ discord_id: string }>(
      `SELECT p.discord_id FROM availability a JOIN profiles p ON p.person_id = a.person_id
       WHERE a.game_id = ? AND a.status = 'in' AND p.discord_id IS NOT NULL AND p.discord_id <> ?
       ORDER BY p.discord_id`,
      gameId,
      writer,
    )
    .toArray()
    .map((one) => one.discord_id);

const teamRoles = (core: Core, teamId: string) =>
  core.storage.sql
    .exec<{ role_id: string }>(
      "SELECT role_id FROM team_roles WHERE team_id = ?",
      teamId,
    )
    .toArray()
    .map((one) => one.role_id);

/* ---- the message in the channel */

const wordOf = (core: Core, postId: string) => {
  const [, id = "", heard = "no"] = postId.split(":");
  const row = core.storage.sql
    .exec<{ text: string | null; game_id: string; updated_by: string }>(
      `SELECT a.text, a.game_id, a.updated_by FROM game_announcements a
       JOIN games g ON g.id = a.game_id AND g.team_id = a.team_id AND g.archived_at IS NULL WHERE a.id = ?`,
      id,
    )
    .toArray()[0];
  const game = row && findCardGame(core.storage.sql, row.game_id);
  return row && game ? { ...row, game, heard: heard as Heard } : undefined;
};

/** The writer's Discord id, so that their own word does not ring them. */
const accountOf = (core: Core, personId: string) =>
  core.storage.sql
    .exec<{ discord_id: string | null }>(
      "SELECT discord_id FROM profiles WHERE person_id = ?",
      personId,
    )
    .toArray()[0]?.discord_id ?? "";

/** Whom the message names, as written above it. */
function heardBy(core: Core, postId: string) {
  const word = wordOf(core, postId);
  if (!word || word.heard === "no") return { users: [], roles: [] };
  return word.heard === "in"
    ? {
        users: inNow(
          core,
          word.game.id,
          accountOf(core, word.updated_by),
        ).slice(0, 100),
        roles: [],
      }
    : { users: [], roles: teamRoles(core, word.game.team_id) };
}

/** The rink guide, or the game's own page where the rink has none. */
function rinkButton(core: Core, game: CardGame) {
  const url = webUrl(
    gameRinkPath(game.id),
    core.storage.kv.get<string>("guild-id"),
  );
  return row([press(rinkGuideFor(game.rink) ? "guide" : "open", url)]);
}

export const wordPost: PostKind = {
  render(core, post) {
    const word = wordOf(core, post.id);
    if (!word) return null;
    if (word.text === null)
      return {
        flags: 32768,
        allowed_mentions: noMentions,
        components: [text("Taken down"), rinkButton(core, word.game)],
      } as Message;
    const { game } = word;
    const { users, roles } = heardBy(core, post.id);
    const named = [
      ...roles.map((id) => `<@&${id}>`),
      ...users.map((id) => `<@${id}>`),
    ].join(" ");
    const written = escapeMarkdown(word.text);
    const said = written.includes("\n") ? written : `**${written}**`;
    const about = `${namesIn(core.storage.sql, game.team_id).written(word.updated_by)}, about ${when(game)} ${name(versus(game))}`;
    return {
      flags: 32768,
      allowed_mentions: noMentions,
      components: [
        text(`${said}\n${about}`),
        ...(named ? [text(named)] : []),
        rinkButton(core, game),
      ],
    } as Message;
  },
  phase: () => "word",
  edges: () => [],
  ring: (_, post) => RINGS_OF[post.id.split(":")[2] as Heard] ?? "team.word",
  startsAt: (core, post) => wordOf(core, post.id)?.game.starts_at,
  mentions(core, post) {
    const { users, roles } = heardBy(core, post.id);
    return { parse: [], users, roles };
  },
};

/* ---- the private views */

const messagesFor = (context: TeamContext, game: CardGame) =>
  gameAnnouncements(context.core.storage.sql, game.team_id, game.id, {
    writerId: context.actor.id,
  });

const upCount = (context: TeamContext, gameId: string) =>
  context.core.storage.sql
    .exec<{ n: number }>(
      "SELECT COUNT(text) AS n FROM game_announcements WHERE game_id = ?",
      gameId,
    )
    .one().n;

const messages = (count: number) =>
  count === 1 ? "1 message" : `${count} messages`;

/** The team's open questions, each with the way to close it or take it down; no answers here. */
const asked = (context: TeamContext, teamId: string) =>
  openQuestions(context.core.storage.sql, teamId, nowSeconds());

/** What is up for a game: each word with its Change, then the next one and the other games. */
export function whatIsUp(
  context: TeamContext,
  game: CardGame,
  { done, at = 0 }: { done?: string; at?: number } = {},
): Message {
  const notes = messagesFor(context, game);
  const names = namesIn(context.core.storage.sql, game.team_id);
  const zone = game.time_zone;
  const questions = asked(context, game.team_id);
  // Fewer words to a page beside questions: a message holds 40 parts.
  const page = PAGE - questions.length;
  const from = Math.min(at, Math.max(0, Math.ceil(notes.length / page) - 1));
  const others = coming(context, game.team_id).filter((g) => g.id !== game.id);
  const writer = context.core.storage.sql;
  const by = (id: string) =>
    writer
      .exec<{ updated_by: string }>(
        "SELECT updated_by FROM game_announcements WHERE id = ?",
        id,
      )
      .one().updated_by;
  const shown: Part[] = notes
    .slice(from * page, (from + 1) * page)
    .map((note) => ({
      type: 9,
      components: [
        {
          type: 10,
          content: `**${escapeMarkdown(note.text)}**\n${names.written(by(note.id))}, ${dayClock(note.updatedAt, zone)}`,
        },
      ],
      accessory: press("mend", `${gid(game.id, "word-mend")}:${note.id}`),
    }));
  const turns = [
    ...(from
      ? [press("newer", `${gid(game.id, "words-page")}:${from - 1}`)]
      : []),
    ...((from + 1) * page < notes.length
      ? [press("older", `${gid(game.id, "words-page")}:${from + 1}`)]
      : []),
  ];
  const what = `${when(game)}`;
  return view({
    done,
    body: [
      text(
        `### ${notes.length ? `${messages(notes.length)} ${notes.length === 1 ? "is" : "are"} up for ${what}` : `Nothing is up for ${what}`}`,
      ),
      ...shown,
      ...questions.map(
        (question): Part => ({
          type: 9,
          components: [
            {
              type: 10,
              content: [
                `**${escapeMarkdown(question.text)}**`,
                openUntil(question, settingsOf(context.core)?.timeZone),
              ]
                .filter(Boolean)
                .join("\n"),
            },
          ],
          accessory: press("mend", gid(question.id, "question-mend")),
        }),
      ),
      line,
      row([
        press("tell", gid(game.id, "word"), { look: "main" }),
        press("askteam", gid(game.id, "question")),
      ]),
      ...(turns.length
        ? [row(turns as unknown as Parameters<typeof row>[0])]
        : []),
      ...(others.length
        ? [
            pick(
              gid(game.id, "words-game"),
              "Another game",
              others.map((other) => ({
                value: other.id,
                label: gameLabel(other),
                note: upCount(context, other.id)
                  ? messages(upCount(context, other.id))
                  : "Nothing up",
              })),
            ),
          ]
        : []),
    ],
    ways: under(context, "everything"),
  });
}

/** The form for a new word; the game it opens on is the one in view. */
function wordForm(context: TeamContext, game: CardGame) {
  const games = coming(context, game.team_id);
  const on = games.some((g) => g.id === game.id) ? game : games[0];
  if (!on)
    return show(
      context,
      refused("No game is coming up", [
        row([press("back", gid(game.id, "words"))]),
      ]),
    );
  const channel = teamPostChannel(context.core, game.team_id);
  const others = inNow(context.core, on.id, context.actor.id).length;
  const fields = [
    F.write("text", "Message", {
      long: true,
      must: true,
      max: ANNOUNCEMENT_MAX,
      about: channel
        ? "Everyone who can read the team channel sees it, with your name"
        : "It shows under the game, with your name",
    }),
    // Discord refuses a choice of one; the form's own id already carries the game.
    ...(games.length > 1
      ? [
          F.choose(
            "about",
            "About",
            games.map((g) => ({
              value: g.id,
              label: gameLabel(g),
              on: g.id === on.id,
            })),
          ),
        ]
      : []),
  ];
  return form(
    gid(on.id, "word-send"),
    "Write to the team",
    (channel
      ? [
          ...fields,
          F.choose("ring", "Ring", [
            {
              value: "no",
              label: "Nobody",
              note: "No one gets a message",
              on: true,
            },
            {
              value: "in",
              label: `Whoever is in on ${dayOf(on).split(",")[0]}`,
              note: others
                ? `${others === 1 ? "1 is in and gets" : `${others} are in and get`} a message`
                : "No one is in yet",
            },
            {
              value: "team",
              label: "The whole team",
              note: "The team's role gets a message",
            },
          ]),
        ]
      : fields) as unknown as Parameters<typeof form>[2],
  );
}

const read = (context: TeamContext, id: string) => {
  const value = modalValue(context.i, id);
  return [value?.value ?? value?.values ?? ""].flat()[0] ?? "";
};

/** The caller as Rally's announcement call takes them, after the Captain's check. */
const change = (
  context: TeamContext,
  checked: {
    game: CardGame;
    seat: {
      personId: string;
      who: { rank: Parameters<typeof eventAction>[1]["rank"] };
    };
  },
  input: Record<string, unknown>,
  id: string,
) =>
  eventAction(
    context.core.storage.sql,
    {
      personId: checked.seat.personId,
      discordId: context.actor.id,
      rank: checked.seat.who.rank,
    },
    nowSeconds(),
    { ...input, team: checked.game.team_id, gameId: checked.game.id },
    settingsOf(context.core)?.timeZone ?? "America/Los_Angeles",
    id,
  );

/** One new word, once per press: saved as Rally saves it, then queued for the channel. */
const send: TeamHandler = (context) => {
  const { core, i } = context;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const about = read(context, "about") || context.target.subject;
    const checked = allowed(context, about);
    if ("error" in checked) return checked.error;
    const { game } = checked;
    const channel = teamPostChannel(core, game.team_id);
    const heard = (read(context, "ring") || "no") as Heard;
    const id = crypto.randomUUID();
    try {
      if (!Object.hasOwn(RINGS_OF, heard))
        throw new InputError("Choose who hears it.");
      const today = core.storage.sql
        .exec<{ n: number }>(
          "SELECT COUNT(*) AS n FROM game_announcements WHERE team_id = ? AND created_at > ?",
          game.team_id,
          nowSeconds() - 86_400,
        )
        .one().n;
      if (today >= WORDS_A_DAY)
        throw new InputError(
          `The team has had ${WORDS_A_DAY} messages in a day.`,
        );
      change(
        context,
        checked,
        { action: "announcement-add", text: read(context, "text") },
        id,
      );
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      return show(
        context,
        kept(context, error.message, gid(context.target.subject, "word-send"), {
          again: gid(game.id, "word"),
        }),
      );
    }
    if (channel)
      core.storage.sql.exec(
        `INSERT OR IGNORE INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, subject)
         VALUES (?, ?, ?, ?, ?, 0, 'team', ?)`,
        `word:${id}:${heard}`,
        WORD_POST,
        channel.channelId,
        (game.ends_at + 7 * 86_400) * 1000,
        Date.now(),
        game.id,
      );
    return show(
      context,
      whatIsUp(context, game, { done: channel ? "It goes out now" : "Saved" }),
    );
  });
};

/** A game's Captain, then what they asked to see. */
const forCaptain =
  (
    run: (
      context: TeamContext,
      checked: Extract<ReturnType<typeof allowed>, { game: CardGame }>,
    ) => object,
  ): TeamHandler =>
  (context) => {
    const checked = allowed(context, context.target.subject);
    return "error" in checked ? checked.error : run(context, checked);
  };

const noteOf = (context: TeamContext, game: CardGame, id: string) =>
  messagesFor(context, game).find((note) => note.id === id);

const gone = (context: TeamContext, game: CardGame) =>
  show(context, whatIsUp(context, game));

const mendForm = (
  game: CardGame,
  note: { id: string; version: number; text: string },
) =>
  form(
    `${gid(game.id, "word-save")}:${note.id}.${note.version}`,
    "Change the message",
    [
      F.write("text", "Message", {
        long: true,
        must: true,
        max: ANNOUNCEMENT_MAX,
        value: note.text,
      }),
      F.choose("keep", "It", [
        { value: "up", label: "Stays up", on: true },
        { value: "down", label: "Take it down" },
      ]),
    ],
  );

const askDown = (
  context: TeamContext,
  game: CardGame,
  note: { id: string; version: number; text: string },
) =>
  view({
    body: [
      text("### Take it down?"),
      text(escapeMarkdown(note.text)),
      row([
        press(
          "take",
          `${gid(game.id, "word-drop")}:${note.id}.${note.version}`,
        ),
        press("keepit", gid(game.id, "words"), { label: "Leave it up" }),
      ]),
    ],
    ways: under(context, "everything"),
  });

/** Edit or take down the version that was read. A newer one is shown instead of being overwritten. */
function write(
  context: TeamContext,
  action: "announcement-edit" | "announcement-remove",
) {
  const { core, i, target } = context;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const checked = allowed(context, target.subject);
    if ("error" in checked) return checked.error;
    const { game } = checked;
    const [id = "", version] = (target.arg ?? "").split(".");
    if (action === "announcement-edit" && read(context, "keep") === "down") {
      const note = noteOf(context, game, id);
      return note
        ? show(context, askDown(context, game, note))
        : gone(context, game);
    }
    let result: ReturnType<typeof eventAction>;
    try {
      result = change(
        context,
        checked,
        {
          action,
          announcementId: id,
          expectedVersion: Number(version),
          ...(action === "announcement-edit" && {
            text: read(context, "text"),
          }),
        },
        id,
      );
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      return show(
        context,
        refused(error.message, [row([press("back", gid(game.id, "words"))])]),
      );
    }
    if ("conflict" in result)
      return show(
        context,
        refused("Someone else changed it. Nothing was saved", [
          row([press("back", gid(game.id, "words"))]),
        ]),
      );
    return show(
      context,
      whatIsUp(context, game, {
        done: action === "announcement-edit" ? "Saved" : "Taken down",
      }),
    );
  });
}

/** `tm:game:<gameId>:<action>[:<arg>]`. */
/** Everything's "Write to the team": what is up for the next game of the teams you write for. */
export const teamWords = (context: TeamContext, teamIds: string[]) => {
  const [game] = teamIds
    .flatMap((id) => coming(context, id))
    .sort((a, b) => a.starts_at - b.starts_at);
  return answerTo(
    context,
    game
      ? whatIsUp(context, game)
      : view({
          body: [text("No game is coming up")],
          ways: under(context, "everything"),
        }),
  );
};

export const WORD_HANDLERS: Partial<Record<string, TeamHandler>> = {
  words: forCaptain((context, { game }) =>
    show(context, whatIsUp(context, game)),
  ),
  "words-page": forCaptain((context, { game }) =>
    show(
      context,
      whatIsUp(context, game, { at: Number(context.target.arg) || 0 }),
    ),
  ),
  "words-game": forCaptain((context, { game }) => {
    const other = findCardGame(context.core.storage.sql, picked(context));
    return show(
      context,
      whatIsUp(context, other?.team_id === game.team_id ? other : game),
    );
  }),
  word: forCaptain((context, { game }) => wordForm(context, game)),
  "word-send": send,
  "word-mend": forCaptain((context, { game }) => {
    const note = noteOf(context, game, context.target.arg ?? "");
    return note ? mendForm(game, note) : gone(context, game);
  }),
  "word-save": (context) => write(context, "announcement-edit"),
  "word-drop": (context) => write(context, "announcement-remove"),
};
