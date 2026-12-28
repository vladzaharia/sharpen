import { REPORT_ABUSE } from "../../core/app-head";
import { enqueueNotice } from "../../core/delivery";
import { playerPaths } from "../../core/player-paths";
import { name, press, rowsOfFour, ticket } from "../../discord/parts";
import { escapeMarkdown, webUrl } from "../../discord-layout";
import { textEmoji } from "../../emojis";
import { InputError } from "../../errors";
import { nameOf } from "../../people/facts";
import { cannotContact, contactLimits } from "../contact";
import { teamMembership } from "../league/matching";
import { messagesOn, STILL_HERE } from "../message";
import { lineupSettings } from "../smartmatch/method";
import { dmId } from "../sub-messages";
import { type Drawing, readDrawing } from "./clip-drawing";
import type { Evidence } from "./evidence";
import { reviewEvidence } from "./evidence";
import { type Finding, isMetric, topics } from "./topics";

type Sql = Pick<SqlStorage, "exec">;

export const CLIP_WORDS = 300;
/** In any day: what one Captain or Alternate sends, and what one player is sent. */
export const DAILY_FROM = 20;
export const DAILY_TO = 5;

/** A clip and words sent to a player, as their own review shows it. */
export type ClipCue = {
  clip: string;
  game: string;
  habit: string;
  words: string;
  drawing?: Drawing;
  from: string;
  /** Who sent it, to block them by. */
  person: string;
};

export function initClipSends(sql: Sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS clip_sends (
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    person_id TEXT NOT NULL,
    clip_id TEXT NOT NULL,
    id TEXT NOT NULL UNIQUE,
    game_id TEXT NOT NULL,
    habit TEXT NOT NULL,
    words TEXT NOT NULL,
    sender_person TEXT NOT NULL,
    refused INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (team_id, person_id, clip_id)
  );
  CREATE TRIGGER IF NOT EXISTS clip_sends_scrimmage_removed AFTER DELETE ON hone_scrimmages BEGIN
    DELETE FROM clip_sends WHERE team_id=OLD.team_id AND game_id='scrimmage-'||OLD.local_date;
  END;
  CREATE TRIGGER IF NOT EXISTS clip_sends_clip_removed AFTER DELETE ON hone_clips BEGIN
    DELETE FROM clip_sends WHERE clip_id=OLD.id;
  END`);
}

/** The drawing of one moment of the clip, beside the words and gone with their row. */
export function initClipDrawings(sql: Sql) {
  if (
    !sql
      .exec(
        "SELECT 1 FROM pragma_table_info('clip_sends') WHERE name='drawing'",
      )
      .toArray().length
  )
    sql.exec(
      "ALTER TABLE clip_sends ADD COLUMN drawing TEXT CHECK (drawing IS NULL OR length(CAST(drawing AS BLOB))<=2048)",
    );
}

type Row = {
  id: string;
  team_id: string;
  person_id: string;
  clip_id: string;
  game_id: string;
  habit: string;
  words: string;
  drawing: string | null;
  sender_person: string;
  refused: number;
};

/** A block in either direction, as "Message a teammate" reads them. */
function blocked(sql: Sql, sender: string, player: string) {
  if (cannotContact(sql, sender, player)) return true;
  return sql
    .exec<{ discord_id: string }>(
      "SELECT discord_id FROM profiles WHERE person_id=?",
      sender,
    )
    .toArray()
    .some(({ discord_id }) =>
      contactLimits(sql, discord_id).people.has(player),
    );
}

/** Whether the clip is this player's now: evidence leaves out a disputed number, another player's cut and withdrawn film. A player's own report holds their findings apart. */
const theirs = (
  findings: Finding[] | undefined,
  habit: string,
  game: string,
  clip: string,
) =>
  findings
    ?.find((f) => f.key === habit)
    ?.games.find((g) => g.id === game)
    ?.clips.some((c) => c.id === clip) === true;

/** Words as sent: the length is checked before anything reads them. A drawing may go without any. */
function words(value: unknown, drawn: boolean) {
  if (typeof value !== "string" || value.length > CLIP_WORDS * 2)
    throw new InputError(`Keep it to ${CLIP_WORDS} characters.`);
  const text = value.replaceAll("\r\n", "\n").trim();
  if (text.length > CLIP_WORDS)
    throw new InputError(`Keep it to ${CLIP_WORDS} characters.`);
  const empty = !/[^\p{C}\p{Z}]/u.test(text);
  if (empty && drawn) return "";
  if (empty || /[\p{Cc}\p{Bidi_Control}]/u.test(text.replaceAll("\n", "")))
    throw new InputError("Write a message.");
  return text;
}

/** The only way a clip is sent. It runs inside the writing turn, and takes only the clip's key, the words and a drawing from the page. */
export function sendClip(
  storage: DurableObjectStorage,
  a: {
    teamId: string;
    userId: string;
    personId?: string;
    staff: boolean;
    admin: boolean;
    review: boolean;
    now: number;
  },
  body: Record<string, unknown>,
) {
  const { sql } = storage;
  const { player, habit, game, clip } = body;
  const me = a.personId;
  if (
    !a.staff ||
    a.admin ||
    !me ||
    !lineupSettings(sql, a.teamId).honePlusEnabled
  )
    throw new InputError("Team unavailable.");
  if (a.review) throw new InputError("Demo. Nothing was sent.");
  const text = words(body.words, body.drawing != null);
  if (
    typeof player !== "string" ||
    player === me ||
    typeof habit !== "string" ||
    !isMetric(habit) ||
    typeof game !== "string" ||
    typeof clip !== "string" ||
    !teamMembership(sql, a.teamId).some((m) => m.personId === player) ||
    !theirs(
      reviewEvidence(sql, a.teamId, a.now, undefined, true).report.players.find(
        (p) => p.id === player,
      )?.findings,
      habit,
      game,
      clip,
    )
  )
    throw new InputError("Clip changed. Open it again.");
  const drawing =
    body.drawing == null
      ? null
      : JSON.stringify(
          readDrawing(
            body.drawing,
            sql
              .exec<{ start: number; end: number }>(
                'SELECT start,"end" FROM hone_clips WHERE id=?',
                clip,
              )
              .one(),
          ),
        );
  const sent = sql
    .exec(
      "SELECT 1 FROM clip_sends WHERE team_id=? AND person_id=? AND clip_id=?",
      a.teamId,
      player,
      clip,
    )
    .toArray().length;
  if (sent) return;
  const count = (column: "sender_person" | "person_id", value: string) =>
    sql
      .exec<{ total: number }>(
        `SELECT COUNT(*) AS total FROM clip_sends WHERE ${column}=? AND created_at>?`,
        value,
        a.now - 86_400,
      )
      .one().total;
  if (
    count("sender_person", me) >= DAILY_FROM ||
    count("person_id", player) >= DAILY_TO
  )
    throw new InputError("Try again tomorrow.");
  // A refusal keeps no words or drawing and reads as sent.
  const refused = blocked(sql, me, player);
  const id = crypto.randomUUID();
  sql.exec(
    "INSERT OR IGNORE INTO clip_sends (team_id,person_id,clip_id,id,game_id,habit,words,drawing,sender_person,refused,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    a.teamId,
    player,
    clip,
    id,
    game,
    habit,
    refused ? "" : text,
    refused ? null : drawing,
    me,
    refused ? 1 : 0,
    a.now,
  );
  if (!refused) queue(storage, id);
}

/** A clip and the words sent with it. */
export function clipMessage(
  row: Pick<Row, "id" | "habit" | "words" | "drawing">,
  sender: string,
  guildId: string,
  url: string,
) {
  return ticket({
    say: topics[row.habit as keyof typeof topics].name,
    facts: [
      // Line by line: no markup, mention or address in the words acts.
      // Each is quoted, so that only the line that says who sent it stands outside.
      ...(row.words
        ? row.words.split("\n").map((line) => `> ${escapeMarkdown(line)}`)
        : []),
      ...(row.drawing ? ["With a drawing"] : []),
      `${textEmoji("people")} From ${name(sender)}`,
    ],
    above: rowsOfFour([
      {
        type: 1,
        components: [
          press("watch", url),
          press("block", dmId(guildId, row.id, "clip-block")),
          press("report", webUrl(REPORT_ABUSE, "")),
        ],
      },
    ]),
  });
}

function queue(storage: DurableObjectStorage, id: string) {
  const { sql } = storage;
  const row = sql.exec<Row>("SELECT * FROM clip_sends WHERE id=?", id).one();
  const guildId = storage.kv.get<string>("guild-id");
  const userId = sql
    .exec<{ discord_id: string }>(
      `SELECT discord_id FROM profiles WHERE person_id=? AND ${STILL_HERE} ORDER BY discord_id`,
      row.person_id,
    )
    .toArray()
    .find((p) => /^\d{17,20}$/.test(p.discord_id))?.discord_id;
  if (!guildId || !userId || !messagesOn(sql, row.person_id)) return;
  const url = new URL(webUrl(playerPaths.hone, guildId));
  url.searchParams.set("team", row.team_id);
  url.searchParams.set("section", "film");
  url.searchParams.set("subject", "personal");
  url.searchParams.set("detail", row.habit);
  url.searchParams.set("game", row.game_id);
  enqueueNotice(storage, {
    id: `clip:${row.id}`,
    userId,
    message: clipMessage(
      row,
      nameOf(sql, row.sender_person),
      guildId,
      url.href,
    ),
    ring: "dm.hone",
    startsAt: null,
    module: "team",
  });
}

/** Who a message's "Block sender" names: only for the player it was sent to. */
export function clipSender(sql: Sql, discordId: string, id: string) {
  const row = sql
    .exec<{ person: string; team: string }>(
      `SELECT c.sender_person person,c.team_id team FROM clip_sends c
       JOIN profiles p ON p.person_id=c.person_id WHERE c.id=? AND p.discord_id=?`,
      id,
      discordId,
    )
    .toArray()[0];
  if (!row) throw new InputError("Clip changed. Open it again.");
  return { source: "player" as const, ...row };
}

/** Asked again as the message leaves: a later block, choice or correction drops it. */
export function clipNoticeReady(
  sql: Sql,
  noticeId: string,
  nowMs = Date.now(),
): "send" | "drop" {
  const row = sql
    .exec<Row>("SELECT * FROM clip_sends WHERE id=?", noticeId.slice(5))
    .toArray()[0];
  if (
    !row ||
    row.refused ||
    !messagesOn(sql, row.person_id) ||
    blocked(sql, row.sender_person, row.person_id) ||
    !teamMembership(sql, row.team_id).some(
      (m) => m.personId === row.person_id,
    ) ||
    !theirs(
      reviewEvidence(
        sql,
        row.team_id,
        Math.floor(nowMs / 1000),
        row.person_id,
        false,
      ).report.personal,
      row.habit,
      row.game_id,
      row.clip_id,
    )
  )
    return "drop";
  return "send";
}

/** What this viewer's review shows: the words only to the player they are for; a Captain or Alternate reads only which clips went. */
export function clipSends(
  sql: Sql,
  a: { teamId: string; personId?: string; staff: boolean; admin: boolean },
  report: Evidence,
) {
  if (a.admin) return {};
  const rows = sql
    .exec<Row>(
      "SELECT * FROM clip_sends WHERE team_id=? ORDER BY created_at,id",
      a.teamId,
    )
    .toArray();
  const cues: ClipCue[] = rows
    .filter(
      (row) =>
        row.person_id === a.personId &&
        !row.refused &&
        !blocked(sql, row.sender_person, row.person_id) &&
        theirs(report.personal, row.habit, row.game_id, row.clip_id),
    )
    .map((row) => ({
      clip: row.clip_id,
      game: row.game_id,
      habit: row.habit,
      words: row.words,
      ...(row.drawing && { drawing: JSON.parse(row.drawing) as Drawing }),
      from: nameOf(sql, row.sender_person),
      person: row.sender_person,
    }));
  const sent = a.staff
    ? rows.map((row) => `${row.person_id}.${row.clip_id}`)
    : [];
  return {
    ...(cues.length && { cues }),
    ...(sent.length && { sent }),
  };
}
