import { Temporal } from "@js-temporal/polyfill";
import {
  BENCH_NOTE,
  REMINDER_LEVEL_REFUSAL,
  REMINDER_LEVELS,
  type ReminderLevel,
  SPOT_NOTE,
} from "../copy";
import { moduleOn, modulesOf } from "../core/module-registry";
import { fact, pick, text, view } from "../discord/parts";
import { answerTo, idOf, under } from "../discord/views/private";
import { modalValue } from "../discord-ui";
import { type EmojiName, textEmoji } from "../emojis";
import { InputError } from "../errors";
import type { TeamContext } from "./discord";
import { personOf } from "./positions";
import { quietTimes } from "./posts";

type Sql = Pick<SqlStorage, "exec">;

/** Saves a player's level; the one write for Discord and any web control. */
export function saveReminderLevel(
  sql: Sql,
  discordId: string,
  value: unknown,
): (typeof REMINDER_LEVELS)[number] {
  const level = REMINDER_LEVELS.find((l) => l.value === value);
  if (!level) throw new InputError(REMINDER_LEVEL_REFUSAL);
  if (!personOf(sql, discordId)) throw new InputError("Profile not found.");
  sql.exec(
    "UPDATE profiles SET reminders = ? WHERE discord_id = ?",
    level.value,
    discordId,
  );
  return level;
}

/** A player's level; everyone starts on Everything. */
export function reminderLevel(sql: Sql, personId: string): ReminderLevel {
  const row = sql
    .exec<{ reminders: string | null }>(
      "SELECT reminders FROM profiles WHERE person_id = ?",
      personId,
    )
    .toArray()[0];
  return (
    REMINDER_LEVELS.find((l) => l.value === row?.reminders)?.value ?? "all"
  );
}

/** The kinds of reminder DM a level decides; the levels' descriptions in copy.ts say which each level sends. */
export type ReminderKind =
  "nudge" | "gameday" | "sub" | "offer" | "change" | "lineup" | "bench";
const KIND_LEVELS: Record<ReminderKind, readonly ReminderLevel[]> = {
  nudge: ["all"],
  gameday: ["all", "gameday"],
  sub: ["all", "gameday"],
  // A sharpening spot nobody asked for.
  offer: ["all", "gameday"],
  change: ["all", "gameday", "essentials"],
  lineup: ["all", "gameday", "essentials"],
  bench: ["all", "gameday"],
};

/** The one place that decides whether a level receives a kind; an unknown level counts as Everything, as everyone starts there. */
export function levelSends(
  level: string | null | undefined,
  kind: ReminderKind,
): boolean {
  const known = REMINDER_LEVELS.find((l) => l.value === level)?.value ?? "all";
  return KIND_LEVELS[kind].includes(known);
}

/** What the level sends this reader, in the words of its choice; the list only to a sharpener. */
export function levelWords(
  storage: Pick<DurableObjectStorage, "sql" | "kv">,
  discordId: string,
  level: ReminderLevel,
): string {
  const { description } = REMINDER_LEVELS.find((l) => l.value === level) ?? {
    description: "",
  };
  return levelSends(level, "bench") && sharpensFor(storage, discordId)
    ? `${description}, ${BENCH_NOTE}`
    : description;
}

/** The holders of the sharpener role, as the list is sent. */
function sharpensFor(
  storage: Pick<DurableObjectStorage, "sql" | "kv">,
  discordId: string,
): boolean {
  const role = storage.kv.get<{ operatorRoleId?: string }>(
    "settings",
  )?.operatorRoleId;
  return (
    Boolean(role) &&
    moduleOn(modulesOf(storage), "sharpening") &&
    storage.sql
      .exec(
        "SELECT 1 FROM profiles pr, json_each(pr.roles) held WHERE pr.discord_id = ? AND held.value = ?",
        discordId,
        role ?? "",
      )
      .toArray().length > 0
  );
}

const AT_ONCE = [
  "game_moved",
  "At once",
  "a game that moves or is cancelled",
] as const;
const YOUR_NIGHT = [
  "locker",
  "On the night",
  "when to leave, your room and your line",
] as const;
const SUB_ASKS = ["roster_sub", "", "Requests to sub"] as const;
/** A sharpening spot, at the levels that are offered one. */
const BENCH = [
  "sharpening",
  "Sharpening list",
  "an hour before a session",
] as const;
const SPOT = [
  "sharpening",
  "Sharpening",
  "a free slot before the game",
] as const;
/** The first line and what reaches the player, for each level. */
const REACHES: Record<
  ReminderLevel,
  { say: string; facts: readonly (readonly [EmojiName, string, string])[] }
> = {
  all: {
    say: "You get everything about your games",
    facts: [
      ["reminder", "Before a game", "In or out, if you have not answered"],
      YOUR_NIGHT,
      AT_ONCE,
      SUB_ASKS,
    ],
  },
  gameday: {
    say: "You get your night, lineup, subs and changes",
    facts: [YOUR_NIGHT, AT_ONCE, SUB_ASKS],
  },
  essentials: {
    say: "You hear when something changes",
    facts: [
      ["lineup_published", "", "Your lineup, when it is set"],
      AT_ONCE,
      ["answer_none", "", "Nobody reminds you to answer"],
    ],
  },
};

/** "22:00" as "10:00 PM". */
const wall = (time: string) =>
  Temporal.PlainTime.from(time).toLocaleString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });

/** The button that opens the list from a message; in a DM it names the guild. */
export const reminderIds = (guildId: string) => ({
  open: guildId ? `tm:dm:${guildId}:-:reminders` : "tm:me:-:reminders",
});

/** The level, what it sends and the list to change it. */
function remindersView(
  context: TeamContext,
  level: ReminderLevel,
  done?: string,
) {
  const { say, facts } = REACHES[level];
  const quiet = quietTimes(context.core)?.team;
  const sharpens = moduleOn(modulesOf(context.core.storage), "sharpening");
  return view({
    ...(done && { done }),
    body: [
      text(
        [
          `### ${say}`,
          ...[
            ...facts,
            ...(sharpens && levelSends(level, "offer") ? [SPOT] : []),
            ...(levelSends(level, "bench") &&
            sharpensFor(context.core.storage, context.actor.id)
              ? [BENCH]
              : []),
          ].map((one) => fact(...one)),
        ].join("\n"),
      ),
      pick(
        idOf(context, "reminders-submit"),
        "What you get",
        REMINDER_LEVELS.map(({ label, value }) => {
          const words = levelWords(
            context.core.storage,
            context.actor.id,
            value,
          );
          return {
            label,
            value,
            note:
              sharpens && levelSends(value, "offer")
                ? `${words}, ${SPOT_NOTE}`
                : words,
          };
        }),
        level,
      ),
      ...(quiet && quiet.quietStart !== quiet.quietEnd
        ? [
            text(
              `${textEmoji("quiet")} From ${wall(quiet.quietStart)} to ${wall(quiet.quietEnd)}, changes and requests wait for morning unless within 12 hours; the rest still arrives`,
            ),
          ]
        : []),
    ],
    ways: under(context, "everything"),
  });
}

/** `reminders` shows the player's level, in a server and in a direct message. */
export function openReminders(context: TeamContext) {
  const sql = context.core.storage.sql;
  const person = personOf(sql, context.actor.id);
  if (!person) throw new InputError("Profile not found.");
  return answerTo(context, remindersView(context, reminderLevel(sql, person)));
}

/** `reminders-submit`: the list's choice, or the form an older message opened. */
export function saveReminders(context: TeamContext) {
  const { core, i, actor } = context;
  const level = saveReminderLevel(
    core.storage.sql,
    actor.id,
    i.data?.values?.[0] ?? modalValue(i, "level")?.values?.[0],
  );
  return answerTo(context, remindersView(context, level.value, level.label));
}
