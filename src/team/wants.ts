/** The Captain's one message a day about what waits for their answer (discord 03). */
import { Temporal } from "@js-temporal/polyfill";
import { enqueueNotice } from "../core/delivery";
import { dayOfDate, gameDateTime } from "../core/game-clock";
import type { Core } from "../core/module";
import {
  type Buttons,
  cut,
  jobs,
  name,
  only,
  pick,
  press,
  sentence,
} from "../discord/parts";
import { under } from "../discord/views/private";
import { InputError } from "../errors";
import { escapeMarkdown } from "../markdown";
import { nameOf } from "../people/facts";
import type { Message } from "../protocol";
import { sha256Hex } from "../sha256";
import { currentCa } from "./alerts";
import { standIn } from "./captain/handover-store";
import { rankRoles } from "./card";
import type { TeamContext, TeamHandler } from "./discord-controls";
import { gameWho } from "./games";
import { answerJoin, openRequests } from "./join-requests";
import { meId } from "./my-games";
import { applyPlayerAction, openClaims } from "./players";
import { queueClaimOutcomes } from "./players-discord";
import { quietTimes } from "./posts";
import { dmId } from "./sub-messages";

export const wantsPrefix = "wants:";
/** 12:15 on the club's clock, and three hours to catch up after a stop. */
const AT = "12:15";
const LATE = 3 * 3600;
const SHOWN = 3;

type Who = ReturnType<typeof gameWho>;
type Want = {
  team: string;
  teamName: string;
  key: string;
  say: string;
  note: string;
  yes: string;
  no: { who: string; gets: string };
  /** A claim says who plays as whom: two that share either can't both be yes. */
  claim?: { person: string; player: string };
  answer: (accept: boolean) => void;
};

const rivalled = (all: readonly Want[], want: Want) => {
  const mine = want.claim;
  return (
    !!mine &&
    all.some(
      (one) =>
        one.key !== want.key &&
        one.team === want.team &&
        (one.claim?.person === mine.person ||
          one.claim?.player === mine.player),
    )
  );
};

const short = (value: string) =>
  sha256Hex(new TextEncoder().encode(value)).slice(0, 8);
const nowSeconds = () => Math.floor(Date.now() / 1000);

/** A typed name on a control, where escape signs would show: only what would ring is broken. */
const plain = (typed: string, most?: number) =>
  cut(typed, most).replace(/@/g, "@\u200b");

/** The note under a whole name: the mention that says which account that is, then what they did. */
function noted(sql: Core["storage"]["sql"], personId: string, did: string) {
  const id = sql
    .exec<{ discord_id: string }>(
      "SELECT discord_id FROM profiles WHERE person_id = ?",
      personId,
    )
    .toArray()[0]?.discord_id;
  return id ? `<@${id}>, ${did}` : did.replace(/^./, (c) => c.toUpperCase());
}

/** What is open for this team and this reader, read through each kind's own right check. */
function open(core: Core, who: Who, teamId: string, now: number): Want[] {
  const { sql } = core.storage;
  const team = sql
    .exec<{ name: string }>(
      "SELECT name FROM teams WHERE id = ? AND archived_at IS NULL",
      teamId,
    )
    .toArray()[0]?.name;
  if (!team) return [];
  const zone = quietTimes(core)?.timeZone;
  const today = gameDateTime(now, zone).toPlainDate();
  let asked: ReturnType<typeof openRequests> = [];
  try {
    asked = openRequests(core, who, teamId, now);
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
  }
  const joins = asked.map((row): Want => {
    const personId = sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM join_requests WHERE id = ?",
        row.id,
      )
      .one().person_id;
    return {
      team: teamId,
      teamName: team,
      key: short(`${teamId}|join|${row.id}`),
      say: `Does ${escapeMarkdown(cut(row.name, 80))} join?`,
      note: noted(
        sql,
        personId,
        `asked ${dayOfDate(gameDateTime(row.askedAt, zone).toPlainDate(), today)}`,
      ),
      yes: `Let ${plain(row.name.split(" ")[0] ?? "")} in`,
      no: { who: cut(row.name, 80), gets: "Not accepted" },
      answer: (accept) => {
        answerJoin(core, who, { id: row.id, accept }, now);
      },
    };
  });
  // Claims name people: only this team's Captain or Alternate reads them.
  const rank = who.rank(teamId);
  const leads =
    who.access.manager || rank === "captain" || rank === "alternate";
  const claims = (leads ? openClaims(sql, teamId) : []).map((row): Want => {
    const full = nameOf(sql, row.personId);
    const yours = ` your ${name(row.player)}?`;
    // The number would take the title to a third line.
    const listed =
      row.number == null
        ? "on the league's list"
        : `number ${name(String(row.number))} on the league's list`;
    return {
      team: teamId,
      teamName: team,
      key: short(`${teamId}|claim|${row.personId}|${row.target}`),
      claim: { person: row.personId, player: row.target },
      say: `Is ${escapeMarkdown(cut(full, 80))}${yours}`,
      note: noted(sql, row.personId, listed),
      yes: `That is ${plain(row.player)}`,
      no: { who: cut(full, 80), gets: `Is not ${cut(row.player)}` },
      answer: (accept) => {
        const { claimOutcomes } = core.storage.transactionSync(() =>
          applyPlayerAction(
            { sql, who, now },
            {
              action: accept ? "player-link" : "player-dismiss",
              items: [{ personId: row.personId, targetRef: row.target }],
            },
          ),
        ) as { claimOutcomes?: Parameters<typeof queueClaimOutcomes>[1] };
        queueClaimOutcomes(core, claimOutcomes ?? []);
      },
    };
  });
  return [...joins, ...claims];
}

/** The message as it is now, or undefined when nothing is open. */
export function wantsMessage(
  core: Core,
  who: Who,
  teamId: string,
  note?: string,
) {
  const all = open(core, who, teamId, nowSeconds());
  const guildId = core.storage.kv.get<string>("guild-id") ?? "";
  const shown = all.slice(0, SHOWN);
  const first = shown[0];
  if (!first) return;
  const id = (keys: Want[], action: string) =>
    dmId(guildId, keys.map((w) => w.key).join(":"), action);
  const more = all.length - 1;
  return jobs({
    say: `${name(first.teamName)}: ${first.say.replace(/^./, (c) => c.toLowerCase())}${more ? ` And ${more} more to settle` : ""}`,
    note,
    items: shown.map((want) => ({
      say: want.say,
      note: want.note,
      button: press("accept", id([want], "wants-yes"), {
        label: want.yes,
        look: "plain",
      }),
    })),
    buttons: buttonsFor(
      shown,
      id,
      shown.some((want) => rivalled(all, want)),
    ),
  });
}

function buttonsFor(
  shown: Want[],
  id: (keys: Want[], action: string) => string,
  clash: boolean,
): Buttons {
  const many = shown.length > 1;
  const no = press("decline", id(shown, "wants-no"), {
    label: many ? "Say no to one" : "Say no",
  });
  if (!many || clash) return [no];
  return [
    press("doall", id(shown, "wants-all"), {
      label: shown.length === 2 ? "Yes to both" : `Yes to all ${shown.length}`,
      look: "main",
    }),
    no,
  ];
}

const settled = (core: Core) =>
  only(
    sentence({
      say: "Nothing is waiting for you",
      buttons: [
        press(
          "calendar",
          meId(
            {
              dm: true,
              guildId: core.storage.kv.get<string>("guild-id") ?? "",
            },
            "-",
            "calendar",
          ),
        ),
      ],
    }),
  );

/** The subject is the keys the message showed: only those are answered, and the first answer counts. */
function pressed(context: TeamContext) {
  const { core, access, actor, target, i } = context;
  const { sql } = core.storage;
  const keys = (target.subject ?? "").split(":");
  const who = gameWho(sql, rankRoles(core), access, actor);
  const values = (i.data as { values?: string[] } | undefined)?.values;
  const now = () =>
    sql
      .exec<{ id: string }>("SELECT id FROM teams WHERE archived_at IS NULL")
      .toArray()
      .flatMap(({ id }) => open(core, who, id, nowSeconds()));
  return { core, who, keys, values, now };
}

const redraw = (
  core: Core,
  who: Who,
  teamId: string | undefined,
  note?: string,
) => ({
  type: 7,
  data: (teamId && wantsMessage(core, who, teamId, note)) || settled(core),
});

const yes: TeamHandler = (context) => {
  const { core, who, keys, now } = pressed(context);
  // One press for several never decides between two, also on an older message.
  const before = now();
  const held = new Set(
    keys.length > 1
      ? before.filter((one) => rivalled(before, one)).map((one) => one.key)
      : [],
  );
  let team: string | undefined;
  let left = false;
  for (const key of keys) {
    const want = now().find((one) => one.key === key);
    if (held.has(key)) left ||= !!want;
    else want?.answer(true);
    team ??= want?.team;
  }
  return redraw(
    core,
    who,
    team ?? now()[0]?.team,
    left ? "Two of these can't both be yes, so they stay open" : undefined,
  );
};

/** "Say no" asks who first, privately. */
const no: TeamHandler = (context) => {
  const { core, keys, now } = pressed(context);
  const choices = now().filter((want) => keys.includes(want.key));
  if (!choices.length) return { type: 4, data: settled(core) };
  const guildId = core.storage.kv.get<string>("guild-id") ?? "";
  return {
    type: 4,
    data: only(
      sentence({
        say: "Who gets a no?",
        select: pick(
          dmId(guildId, "pick", "wants-pick"),
          "Pick one",
          choices.map((want) => ({
            label: plain(want.no.who, 80),
            value: want.key,
            note: plain(want.no.gets, 80),
          })),
        ),
        buttons: under(context, "everything"),
      }),
    ),
  };
};

const picked: TeamHandler = (context) => {
  const { core, values, now } = pressed(context);
  const want = now().find((one) => one.key === values?.[0]);
  if (!want) return { type: 7, data: settled(core) };
  want.answer(false);
  return {
    type: 7,
    data: only(
      sentence({
        say: `${escapeMarkdown(want.no.who)}: ${escapeMarkdown(want.no.gets)}`,
      }),
    ),
  };
};

export const DM_WANTS_HANDLERS: Partial<Record<string, TeamHandler>> = {
  "wants-yes": yes,
  "wants-all": yes,
  "wants-no": no,
  "wants-pick": picked,
};

/* ---- once a day */
export function* captains(core: Core) {
  for (const { id } of core.storage.sql
    .exec<{ id: string }>("SELECT id FROM teams WHERE archived_at IS NULL")
    .toArray()) {
    const ranked = currentCa(core, id);
    const captain = ranked.filter((one) => one.rank === "captain");
    // Also who stands in: which of the two hears is decided when it is sent.
    const heard = new Set(
      (captain.length ? captain : ranked).flatMap((one) => [
        one,
        standIn(core.storage.sql, id, one, ranked, nowSeconds()),
      ]),
    );
    for (const one of heard) yield { teamId: id, one };
  }
}

const asWho = (discordId: string, rank: string): Who => ({
  access: { manager: false },
  actorId: discordId,
  rank: () => rank as ReturnType<Who["rank"]>,
});

const installed = (core: Core) =>
  core.storage.sql
    .exec(
      "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='captain_lists'",
    )
    .toArray().length > 0;

const dueOn = (date: string, zone: string) =>
  Math.floor(
    Temporal.ZonedDateTime.from(`${date}T${AT}[${zone}]`).epochMilliseconds /
      1000,
  );

/** Marks the day for each Captain who has something open, and queues the one message. */
export function sweepWants(core: Core, now: number) {
  const zone = quietTimes(core)?.timeZone;
  if (!zone || !installed(core)) return;
  const day = gameDateTime(now, zone).toPlainDate().toString();
  const at = dueOn(day, zone);
  if (now < at || now > at + LATE) return;
  const { sql } = core.storage;
  for (const { teamId, one } of captains(core)) {
    const id = short(`${teamId}|${one.personId}|wants|${day}`);
    if (sql.exec("SELECT 1 FROM captain_lists WHERE id = ?", id).toArray()[0])
      continue;
    if (!open(core, asWho(one.discordId, one.rank), teamId, now).length)
      continue;
    sql.exec(
      "INSERT INTO captain_lists (id, team_id, person_id, kind, day, made_at, seen) VALUES (?, ?, ?, 'wants', ?, ?, '')",
      id,
      teamId,
      one.personId,
      day,
      now,
    );
    enqueueNotice(core.storage, {
      id: `${wantsPrefix}${id}`,
      userId: one.discordId,
      ring: "captain.today",
      startsAt: null,
      module: "team",
      at: Date.now(),
      message: {} as Message,
    });
  }
}

/** Noon's next quarter, only while somebody waits for an answer. */
export function wantsWake(core: Core, now: number): number[] {
  const zone = quietTimes(core)?.timeZone;
  if (!zone || !installed(core)) return [];
  const waiting = [...captains(core)].some(
    ({ teamId, one }) =>
      open(core, asWho(one.discordId, one.rank), teamId, now).length,
  );
  if (!waiting) return [];
  const today = gameDateTime(now, zone).toPlainDate();
  const at = dueOn(today.toString(), zone);
  return [
    (at > now ? at : dueOn(today.add({ days: 1 }).toString(), zone)) * 1000,
  ];
}

/** Who has handed over waits for the one who has the team, and hears it if that one did not. */
function keptFor(
  core: Core,
  row: { team_id: string; day: string },
  me: string,
  noticeId: string,
) {
  const { sql } = core.storage;
  const seats = currentCa(core, row.team_id);
  const mine = seats.find((seat) => seat.personId === me);
  if (!mine) return;
  const to = standIn(sql, row.team_id, mine, seats, nowSeconds());
  if (to.personId === me) return;
  const id = short(`${row.team_id}|${to.personId}|wants|${row.day}`);
  if (
    sql
      .exec("SELECT 1 FROM captain_lists WHERE id = ? AND shown = 'sent'", id)
      .toArray()[0]
  )
    return "drop";
  const theirs = sql
    .exec<{ at: number }>(
      "SELECT next_attempt AS at FROM notices WHERE id = ?",
      `${wantsPrefix}${id}`,
    )
    .toArray()[0];
  if (!theirs) return;
  sql.exec(
    "UPDATE notices SET next_attempt = ? WHERE id = ?",
    Math.max(theirs.at, Date.now()) + 60_000,
    noticeId,
  );
  return "wait";
}

export const wantsSent = (core: Core, noticeId: string) =>
  core.storage.sql.exec(
    "UPDATE captain_lists SET shown = 'sent' WHERE id = ?",
    noticeId.slice(wantsPrefix.length),
  );

/** Drawn when it is sent: nothing open by then, nothing goes. */
export function wantsReady(
  core: Core,
  noticeId: string,
): "send" | "drop" | "wait" {
  const { sql } = core.storage;
  const row = sql
    .exec<{ team_id: string; person_id: string; day: string }>(
      "SELECT team_id, person_id, day FROM captain_lists WHERE id = ?",
      noticeId.slice(wantsPrefix.length),
    )
    .toArray()[0];
  const seat =
    row &&
    [...captains(core)].find(
      (c) => c.teamId === row.team_id && c.one.personId === row.person_id,
    );
  if (!row || !seat) return "drop";
  const kept = keptFor(core, row, row.person_id, noticeId);
  if (kept) return kept;
  const message = wantsMessage(
    core,
    asWho(seat.one.discordId, seat.one.rank),
    row.team_id,
  );
  if (!message) return "drop";
  sql.exec(
    "UPDATE notices SET message = ? WHERE id = ?",
    JSON.stringify(message),
    noticeId,
  );
  return "send";
}
