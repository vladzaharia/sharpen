/** A game's lines to its Captain: send them, swap two, rebuild. Once they are out, a change goes out as it is made. */

import { lineWords } from "../../copy";
import { gameDateTime, monthDay, weekdayOf } from "../../core/game-clock";
import { runMutation } from "../../core/ledger";
import type { Core } from "../../core/module";
import {
  F,
  fact,
  form,
  type Part,
  pick,
  press,
  row,
  text,
} from "../../discord/parts";
import { says } from "../../discord/refusals";
import { escapeMarkdown, webUrl } from "../../discord-layout";
import { modalValue } from "../../discord-ui";
import {
  type EmojiName,
  lineEmoji,
  pairEmoji,
  positionEmoji,
  textEmoji,
} from "../../emojis";
import { InputError } from "../../errors";
import type { Message } from "../../protocol";
import { answersFor } from "../availability";
import { type CardGame, lineupState } from "../card";
import type { TeamContext, TeamHandler } from "../discord";
import {
  applyApprovalAction,
  issuesHash,
  type PublishGate,
  PublishIssuesError,
  publishIssues,
} from "../eligibility";
import type { standing } from "../game-discord";
import { issueLines, issuesLine } from "../issues-view";
import {
  onIce,
  sameSpot,
  slotKind,
  slotLine,
  slotOrder,
} from "../lineup-slots";
import { queueLineupChanged } from "../nudges";
import { cardPostId, quietTimes } from "../posts";
import {
  ensureRoster,
  isPositionsNote,
  moveSlot,
  overMaximum,
  publishFill,
  publishRoster,
  type Roster,
  type RosterSlot,
  readRoster,
  rebuildRoster,
  SCRATCH,
  SPARE,
  scratchSlots,
  slotPosition,
  slotWords,
  stagedChanges,
} from "../roster";
import { quietAdjust } from "../timing";
import {
  allowed,
  findCardGame,
  gid,
  isOpen,
  namesIn,
  nowSeconds,
  partView,
  show,
  when,
  whoOf,
} from "./part";

/** What the list under the lines needs from the roll: a game without lines shows the roll instead. */
export type NoLines = (context: TeamContext, game: CardGame) => Message;

/* ---- sending */

/** In quiet hours the card is edited in place instead of reposted (8.5). */
const quiet = (core: Core, now: number) => {
  const time = quietTimes(core);
  return (
    !!time &&
    quietAdjust(
      now,
      undefined,
      time.timeZone,
      time.team.quietStart,
      time.team.quietEnd,
    ) !== now
  );
};

/**
 * Sending the lines: the lineup, the card's revision (and its repost on the first send) and the Lineup changed
 * DMs are one transaction, so a restart before the card is edited finishes the edit, and a redelivered or
 * repeated press changes nothing. Automatic publish and Apply on a late alert use it too.
 */
export function publishLineup(
  core: Core,
  gameId: string,
  by: string,
  revision: number,
  now: number,
  gate?: PublishGate,
): { changed: boolean; first: boolean; told: number } {
  const sql = core.storage.sql;
  const result = publishRoster(sql, gameId, by, revision, now, gate);
  if (!result.changed) return { changed: false, first: false, told: 0 };
  sql.exec(
    "UPDATE posts SET revision = revision + 1, repost = CASE WHEN ? THEN 1 ELSE repost END WHERE id = ?",
    result.first && !quiet(core, now) ? 1 : 0,
    cardPostId(gameId),
  );
  return {
    changed: true,
    first: result.first,
    told: result.first
      ? 0
      : queueLineupChanged(core, gameId, result.moved, now),
  };
}

/** Move In on a late alert: one fill published, the card edited and the players it moved told, in the caller's transaction. */
export function publishFillLineup(
  core: Core,
  gameId: string,
  by: string,
  revision: number,
  slot: string,
  personId: string,
  now: number,
  gate?: PublishGate,
): number {
  const sql = core.storage.sql;
  const result = publishFill(
    sql,
    gameId,
    by,
    revision,
    slot,
    personId,
    now,
    gate,
  );
  sql.exec(
    "UPDATE posts SET revision = revision + 1 WHERE id = ?",
    cardPostId(gameId),
  );
  return queueLineupChanged(core, gameId, result.moved, now);
}

/* ---- the view */

const channelOf = (sql: SqlStorage, teamId: string) => {
  const id = sql
    .exec<{ channel_id: string | null }>(
      "SELECT channel_id FROM teams WHERE id = ?",
      teamId,
    )
    .toArray()[0]?.channel_id;
  return id ? `<#${id}>` : "";
};

/** The lines as facts: one for each line, pair and goalie, then the spares and who is not playing. */
function lineFacts(slots: RosterSlot[], who: (id: string | null) => string) {
  const groups = new Map<string, RosterSlot[]>();
  for (const s of [...slots].sort((a, b) => slotOrder(a.slot, b.slot))) {
    const kind = slotKind(s.slot);
    const numbered = kind === "line" || kind === "pair" || kind === "goal";
    if (!s.personId && !numbered) continue;
    const key = numbered ? `${kind}:${slotLine(s.slot)}` : kind;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  const pairs = [...groups.keys()].filter((k) => k.startsWith("pair")).length;
  return [...groups].map(([key, group]) => {
    const [kind, number] = key.split(":");
    const n = Number(number);
    const [emoji, label]: [EmojiName, string] =
      kind === "line"
        ? [lineEmoji(n), `Line ${n}`]
        : kind === "pair"
          ? pairs > 1
            ? [pairEmoji(n), `D pair ${n}`]
            : ["pos_d", lineWords.defense]
          : kind === "goal"
            ? ["pos_g", n === 1 ? lineWords.goalie : lineWords.backup]
            : kind === "spare"
              ? ["roster_spare", lineWords.spare]
              : kind === "scratch"
                ? ["roster_scratch", lineWords.scratch]
                : ["people", lineWords.unplaced];
    return fact(
      emoji,
      label,
      group
        .map((s) => (s.personId ? who(s.personId) : lineWords.openSpot))
        .join(", "),
    );
  });
}

const POSITION = { C: "center", W: "the wing", D: "defense" } as const;

/** Who stands somewhere other than their first choice. */
function secondChoices(
  slots: RosterSlot[],
  who: (id: string | null) => string,
) {
  const below = slots.flatMap((s) => {
    const position = slotPosition(s.slot);
    return s.personId &&
      onIce(s.slot) &&
      (position === "C" || position === "W" || position === "D") &&
      (s.rankUsed ?? 1) > 1
      ? [{ position, words: lineWords.on(who(s.personId), POSITION[position]) }]
      : [];
  });
  const first = below[0];
  return first
    ? fact(
        positionEmoji(first.position, true),
        lineWords.second,
        below.map((one) => one.words).join(", "),
      )
    : "";
}

/** More dressed than the maximum: who to offer for sitting out, the suggested ones first. */
const overFact = (
  sql: SqlStorage,
  roster: Roster,
  who: (id: string | null) => string,
) => {
  const over = overMaximum(sql, roster);
  if (!over) return undefined;
  const guests = new Set(
    answersFor(sql, roster.gameId)
      .filter((one) => one.guest === 1)
      .map((one) => one.person_id),
  );
  const dressed = roster.slots.filter(
    (s) => s.personId && slotKind(s.slot) !== "scratch",
  );
  const first = (s: RosterSlot) => Number(!over.suggested.includes(s.slot));
  const options = dressed
    .sort((a, b) => first(a) - first(b))
    .map((s) => ({
      label: who(s.personId),
      value: s.slot,
      ...(guests.has(s.personId as string) && { note: lineWords.sub }),
    }));
  return { ...over, options };
};

type Shown = { done?: string; refused?: boolean };

/** Sent lines with something a send would do: a change that waits, or a positions note it clears. */
const waiting = (roster: Roster) =>
  stagedChanges(roster) > 0 || roster.needsReview.some(isPositionsNote);

export function linesView(
  context: TeamContext,
  game: CardGame,
  roster: Roster,
  { done, refused }: Shown = {},
): Message {
  const { core } = context;
  const sql = core.storage.sql;
  const open = isOpen(game, nowSeconds());
  const { plain, written: who } = namesIn(sql, game.team_id);
  const placed = roster.slots.some((s) => s.personId);
  const out = roster.state === "published";
  const staged = out ? stagedChanges(roster) : 0;
  const unsent = out && waiting(roster);
  const over = open ? overFact(sql, roster, plain) : undefined;
  const head = !open
    ? lineWords.closed(when(game))
    : over
      ? lineWords.tooMany(
          over.limit + over.over,
          over.limit,
          weekdayOf(gameDateTime(game.starts_at, game.time_zone)),
        )
      : out
        ? lineWords.sent(when(game), channelOf(sql, game.team_id))
        : placed
          ? lineWords.ready(when(game))
          : lineWords.nobody(when(game));
  const short = lineupState(
    core,
    game,
    answersFor(sql, game.id).filter(
      (one) => one.status === "in" && one.wait_seq === null,
    ),
  );
  const facts = [
    ...(placed ? lineFacts(roster.slots, who) : []),
    out ? "" : secondChoices(roster.slots, who),
    short.tone === "short" ? short.text : "",
    staged ? `${textEmoji("warning")} ${lineWords.unsent(staged)}` : "",
    ...roster.needsReview.map(
      (note) => `${textEmoji("warning")} ${escapeMarkdown(note)}`,
    ),
    issuesLine(sql, game.id),
  ].filter(Boolean);
  const rev = roster.revision;
  const send = !out || unsent;
  const rebuild = press("rebuild", gid(game.id, `rebuild:${rev}`), {
    look: "plain",
  });
  // Rebuild throws away moves made by hand. Sent lines also wait for it: answers do not rebuild them.
  const rebuildable = roster.slots.some((slot) =>
    slot.personId
      ? slot.locked || (out && slotKind(slot.slot) === "unplaced")
      : out && onIce(slot.slot),
  );
  // Three to a row, so that each keeps its emoji on a phone: with Send first, Rebuild moves down.
  const first = [
    ...(send
      ? [
          {
            ...press("sendlines", gid(game.id, `publish:${rev}`), {
              label: out ? lineWords.sendChanges : lineWords.send,
              look: "main",
            }),
            disabled: !placed,
          },
        ]
      : []),
    { ...press("swaptwo", gid(game.id, `swap:${rev}`)), disabled: !placed },
    ...(send || !rebuildable ? [] : [rebuild]),
    press("moveplayers", webUrl(`/apps/gameday/${game.id}`)),
  ];
  const second = send && rebuildable ? [{ ...rebuild, disabled: !placed }] : [];
  const sitting = over
    ? [
        pick(
          gid(game.id, `sit:${rev}`),
          lineWords.sit,
          over.options,
          undefined,
          over.over,
        ),
      ]
    : [];
  const buttons: Part[] = open
    ? [first, second]
        .filter((set) => set.length)
        .map((set) => row(set as unknown as Parameters<typeof row>[0]))
    : [];
  return partView(context, game, "lines", {
    done: refused ? undefined : done,
    body: [
      text(`### ${head}${refused && done ? `\n${done}` : ""}`),
      ...(facts.length ? [text(facts.join("\n"))] : []),
      ...sitting,
      ...buttons,
    ],
  });
}

/** What still stands against sending: each thing, the approval that would clear it, and the send over it. */
function openIssues(
  context: TeamContext,
  game: CardGame,
  error: PublishIssuesError,
  revision: number,
) {
  const sql = context.core.storage.sql;
  const { plain, written: who } = namesIn(sql, game.team_id);
  const [first, ...more] = unlisted(sql, game.id);
  const lines = issueLines(sql, error.issues);
  // Not being on the league's list stops nothing, but it is one of the things asked about.
  const waiting = error.issues.flatMap((issue) =>
    issue.kind === "not-on-roster" && issue.personId ? [issue.personId] : [],
  );
  const count = lines.length + waiting.length;
  const sub = !lines.length && waiting.length === 1 ? waiting[0] : undefined;
  const roster = readRoster(sql, game.id);
  // Changes that wait are not in the channel yet, whatever stands against sending them.
  const staged = roster?.state === "published" ? stagedChanges(roster) : 0;
  const theirs = roster?.slots.find((s) => s.personId === sub);
  const facts = sub
    ? [
        fact("elig_approved", "", lineWords.approval),
        ...(theirs && roster
          ? lineFacts(
              roster.slots.filter(
                (s) =>
                  slotKind(s.slot) === slotKind(theirs.slot) &&
                  s.line === theirs.line,
              ),
              who,
            )
          : []),
      ]
    : [
        ...lines.map((line) => line.text),
        ...(waiting.length
          ? [
              fact(
                "elig_approved",
                waiting.map(who).join(", "),
                lineWords.approval,
              ),
            ]
          : []),
      ];
  const head = sub
    ? lineWords.unapproved(who(sub))
    : count > 1
      ? lineWords.open(count)
      : lineWords.anyway;
  return show(
    context,
    partView(context, game, "lines", {
      body: [
        text(`### ${head}`),
        text(
          [
            ...facts,
            ...(staged
              ? [`${textEmoji("warning")} ${lineWords.unsent(staged)}`]
              : []),
          ].join("\n"),
        ),
        row([
          ...(first
            ? [
                press("approvesub", gid(game.id, "approve"), {
                  label: more.length
                    ? lineWords.approveAny
                    : lineWords.approve(plain(first)),
                }),
              ]
            : []),
          press(
            "sendanyway",
            gid(game.id, `publish-anyway:${revision}.${error.hash}`),
          ),
        ] as unknown as Parameters<typeof row>[0]),
      ],
    }),
  );
}

/* ---- writes */

type Seat = NonNullable<ReturnType<typeof standing>>;
type Result = Shown & { message?: object };

const current = (context: TeamContext, game: CardGame) => {
  const roster = readRoster(context.core.storage.sql, game.id);
  if (!roster) throw new InputError(lineWords.changedBy());
  return roster;
};

/** The roster a press was made on; one changed since is refused, and says by whom. */
function asShown(context: TeamContext, game: CardGame, revision: number) {
  const roster = current(context, game);
  if (roster.revision !== revision)
    throw new InputError(
      lineWords.changedBy(
        roster.updatedBy
          ? namesIn(context.core.storage.sql, game.team_id).written(
              roster.updatedBy,
            )
          : undefined,
      ),
    );
  return roster;
}

const argOf = (context: TeamContext) =>
  Number((context.target.arg ?? "-1").split(".")[0]);

/** A lineup write for the game's Captain or Alternate: once per interaction, refused once the game starts. */
const write =
  (
    noLines: NoLines,
    act: (
      context: TeamContext,
      game: CardGame,
      seat: Seat,
      now: number,
    ) => Result,
  ): TeamHandler =>
  (context) => {
    const { core, i, target } = context;
    const sql = core.storage.sql;
    return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
      const checked = allowed(context, target.subject);
      if ("error" in checked) return checked.error;
      const { game, seat } = checked;
      const now = nowSeconds();
      if (game.lineup_enabled === 0)
        return show(context, noLines(context, game));
      let result: Result;
      try {
        if (!isOpen(game, now))
          throw new InputError(
            says("underway", { time: `<t:${game.starts_at}:t>` }),
          );
        result = act(context, game, seat, now);
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
        result = {
          refused: true,
          done: `${textEmoji("denied")} ${error.message}`.slice(0, 300),
        };
      }
      if (result.message) return result.message;
      const roster =
        readRoster(sql, game.id) ??
        ensureRoster(sql, game.id, seat.personId, now);
      return show(context, linesView(context, game, roster, result));
    });
  };

/** Once the lines are out, a change goes out as it is made; what stands against it is asked first. */
function sendOn(
  context: TeamContext,
  game: CardGame,
  seat: Seat,
  now: number,
  done: string,
): Result {
  const roster = current(context, game);
  if (roster.state !== "published") return { done };
  try {
    publishLineup(context.core, game.id, seat.personId, roster.revision, now);
  } catch (error) {
    if (!(error instanceof PublishIssuesError)) throw error;
    return { message: openIssues(context, game, error, roster.revision) };
  }
  return { done };
}

const send = (anyway: boolean) => (noLines: NoLines) =>
  write(noLines, (context, game, seat, now) => {
    const revision = argOf(context);
    // Sent already, by this press or another: the roster it was pressed on is the one that is out.
    const standing = current(context, game);
    if (standing.state === "published" && !waiting(standing))
      return { done: lineWords.same };
    // A player who is not on the league's list is asked about, though nothing stops the send.
    const sql = context.core.storage.sql;
    if (
      !anyway &&
      standing.revision === revision &&
      unlisted(sql, game.id).length
    ) {
      const issues = publishIssues(sql, game.id).filter(
        (issue) => issue.hard || issue.kind === "not-on-roster",
      );
      const ask = new PublishIssuesError(issues, issuesHash(issues), false);
      return { message: openIssues(context, game, ask, revision) };
    }
    let result: ReturnType<typeof publishLineup>;
    try {
      result = publishLineup(
        context.core,
        game.id,
        seat.personId,
        revision,
        now,
        anyway
          ? { acknowledged: context.target.arg?.split(".")[1] ?? null }
          : undefined,
      );
    } catch (error) {
      if (!(error instanceof PublishIssuesError)) throw error;
      return { message: openIssues(context, game, error, revision) };
    }
    return {
      done: !result.changed
        ? lineWords.same
        : result.first
          ? lineWords.delivered
          : lineWords.updated,
    };
  });

/** Every place a player can be sent: the others on the lines, the open spots, the bench. */
function swapForm(context: TeamContext, game: CardGame, roster: Roster) {
  const who = namesIn(context.core.storage.sql, game.team_id).plain;
  const placed = roster.slots
    .filter((s) => s.personId)
    .sort(
      (a, b) =>
        Number(onIce(b.slot)) - Number(onIce(a.slot)) ||
        slotOrder(a.slot, b.slot),
    );
  const player = (s: RosterSlot) => ({
    label: `${who(s.personId)}, ${slotWords(s.slot)}`,
    value: s.slot.toLowerCase(),
  });
  const open = roster.slots
    .filter((s) => !s.personId && onIce(s.slot))
    .map((s) => ({
      label: `${lineWords.openSpot}, ${slotWords(s.slot)}`,
      value: s.slot.toLowerCase(),
    }));
  const bench = [
    { label: lineWords.spare, value: SPARE },
    { label: lineWords.scratch, value: SCRATCH },
  ];
  return form(
    gid(game.id, `swap-submit:${roster.revision}`),
    lineWords.swapTitle,
    [
      F.select("one", lineWords.take, placed.map(player)),
      F.select("two", lineWords.swapWith, [
        ...[...open, ...placed.map(player)].slice(0, 25 - bench.length),
        ...bench,
      ]),
    ],
  );
}

const chosen = (context: TeamContext, id: string) =>
  modalValue(context.i, id)?.values?.[0] ?? "";

const swapped = (noLines: NoLines) =>
  write(noLines, (context, game, seat, now) => {
    const sql = context.core.storage.sql;
    const roster = asShown(context, game, argOf(context));
    const from = chosen(context, "one").toUpperCase();
    const value = chosen(context, "two");
    const away = value === SPARE || value === SCRATCH;
    const to = away ? value : value.toUpperCase();
    const one = roster.slots.find((s) => s.slot === from)?.personId;
    const two = roster.slots.find((s) => s.slot === to)?.personId;
    if (!one || from === to || sameSpot(from, to))
      throw new InputError(lineWords.pick);
    const move = (a: string, b: string, revision = roster.revision) =>
      moveSlot(sql, game.id, seat.personId, a, b, revision, now);
    const bench = (slot: string) =>
      slotKind(slot) === "scratch" ? SCRATCH : SPARE;
    if (away) {
      // Sent where they already are.
      if (!onIce(from) && slotKind(from) !== "unplaced" && bench(from) === to)
        throw new InputError(lineWords.pick);
      move(from, to);
    } else if (onIce(to) || !two) move(from, to);
    // Only a place on the lines takes a player, so the one who stands there is the one moved.
    else if (onIce(from)) move(to, from);
    else {
      const kinds = [slotKind(from), slotKind(to)];
      if (kinds.includes("unplaced")) throw new InputError(lineWords.onLines);
      if (kinds[0] === kinds[1]) throw new InputError(lineWords.pick);
      const moved = move(from, bench(to));
      move(to, bench(from), moved.revision);
    }
    const who = namesIn(sql, game.team_id).written;
    return sendOn(
      context,
      game,
      seat,
      now,
      two
        ? lineWords.swapped(who(one), who(two))
        : to === SCRATCH
          ? lineWords.out(who(one))
          : lineWords.moved(
              who(one),
              to === SPARE ? lineWords.spare : slotWords(to),
            ),
    );
  });

const scratched = (noLines: NoLines) =>
  write(noLines, (context, game, seat, now) => {
    const sql = context.core.storage.sql;
    const roster = asShown(context, game, argOf(context));
    const who = namesIn(sql, game.team_id).written;
    const over = overMaximum(sql, roster);
    if (!over) return {};
    const people = over.suggested
      .map((slot) =>
        who(roster.slots.find((s) => s.slot === slot)?.personId ?? ""),
      )
      .join(", ");
    scratchSlots(
      sql,
      game.id,
      seat.personId,
      roster.revision,
      over.suggested,
      now,
    );
    return sendOn(context, game, seat, now, lineWords.takenOut(people));
  });

const sat = (noLines: NoLines) =>
  write(noLines, (context, game, seat, now) => {
    const sql = context.core.storage.sql;
    const roster = asShown(context, game, argOf(context));
    const who = namesIn(sql, game.team_id).written;
    const slots = (context.i.data as { values?: string[] }).values ?? [];
    const names = roster.slots
      .filter((s) => s.personId && slots.includes(s.slot))
      .map((s) => who(s.personId ?? ""));
    if (!names.length) return {};
    scratchSlots(sql, game.id, seat.personId, roster.revision, slots, now);
    return sendOn(
      context,
      game,
      seat,
      now,
      lineWords.takenOut(names.join(", ")),
    );
  });

const askRebuild = (noLines: NoLines) =>
  write(noLines, (context, game) => {
    const roster = asShown(context, game, argOf(context));
    const moved = roster.slots.filter((s) => s.locked && s.personId).length;
    const yes = gid(game.id, `rebuild-confirm:${roster.revision}`);
    return {
      message: show(
        context,
        partView(context, game, "lines", {
          body: [
            text(`### ${lineWords.rebuild(Math.ceil(moved / 2))}`),
            row([
              press("rebuild", yes),
              press("keepmine", gid(game.id, "lineup")),
            ]),
          ],
        }),
      ),
    };
  });

const rebuilt = (noLines: NoLines) =>
  write(noLines, (context, game, seat, now) => {
    const roster = asShown(context, game, argOf(context));
    rebuildRoster(
      context.core.storage.sql,
      game.id,
      seat.personId,
      roster.revision,
      now,
      { dropMoves: true },
    );
    return sendOn(context, game, seat, now, lineWords.rebuilt);
  });

/* ---- approving a sub from the lines */

/** The lineup's players the league roster does not list: the ones an approval can cover. */
const unlisted = (sql: SqlStorage, gameId: string) => [
  ...new Set(
    publishIssues(sql, gameId)
      .filter((issue) => issue.kind === "not-on-roster" && issue.personId)
      .map((issue) => issue.personId as string),
  ),
];

/** Who, for this game or the rest of the season, and a note others see. */
const openApprove =
  (noLines: NoLines): TeamHandler =>
  (context) => {
    const checked = allowed(context, context.target.subject);
    if ("error" in checked) return checked.error;
    const { game } = checked;
    const sql = context.core.storage.sql;
    const ids = unlisted(sql, game.id).slice(0, 25);
    if (!ids.length) return show(context, noLines(context, game));
    const who = namesIn(sql, game.team_id).plain;
    const found = sql
      .exec<{ season_ref: string | null }>(
        "SELECT season_ref FROM games WHERE id = ?",
        game.id,
      )
      .toArray()[0];
    const only = ids.length === 1 ? ids[0] : undefined;
    const day = `${weekdayOf(gameDateTime(game.starts_at, game.time_zone))}, ${monthDay(game.starts_at, nowSeconds(), game.time_zone)}`;
    // Discord takes no list of one: without a season the approval is for this game.
    const scope = found?.season_ref
      ? [
          F.choose("scope", lineWords.approveFor, [
            {
              label: game.opponent ? `${day} vs ${game.opponent}` : day,
              value: "game",
              on: true,
            },
            { label: lineWords.forSeason, value: "season" },
          ]),
        ]
      : [];
    const note = F.write("note", lineWords.note, {
      max: 60,
      hint: lineWords.noteHint,
      about: lineWords.noteSeen,
    });
    return only
      ? form(
          gid(game.id, `approve-submit:${only}`),
          lineWords.approveTitle(who(only)),
          [...scope, note] as unknown as Parameters<typeof form>[2],
        )
      : form(gid(game.id, "approve-submit"), lineWords.approveAny, [
          F.select(
            "player",
            lineWords.player,
            ids.map((id, at) => ({ label: who(id), value: id, on: !at })),
          ),
          ...scope,
          note,
        ] as unknown as Parameters<typeof form>[2]);
  };

const submitApprove = (noLines: NoLines) =>
  write(noLines, (context, game) => {
    const { core } = context;
    const personId = context.target.arg || chosen(context, "player");
    applyApprovalAction(
      { sql: core.storage.sql, who: whoOf(context), now: nowSeconds() },
      "approval-set",
      {
        gameId: game.id,
        personId,
        scope: chosen(context, "scope") || "game",
        note: (modalValue(context.i, "note")?.value ?? "").trim(),
      },
    );
    return {
      done: lineWords.approved(
        namesIn(core.storage.sql, game.team_id).written(personId),
      ),
    };
  });

/** The lines of a game, drafted or brought up to date on the way in. */
export const openLines =
  (noLines: NoLines): TeamHandler =>
  (context) => {
    const { core, i, target } = context;
    return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
      const checked = allowed(context, target.subject);
      if ("error" in checked) return checked.error;
      const game = findCardGame(core.storage.sql, checked.game.id) as CardGame;
      if (game.lineup_enabled === 0)
        return show(context, noLines(context, game));
      const roster = ensureRoster(
        core.storage.sql,
        game.id,
        checked.seat.personId,
        nowSeconds(),
      );
      return show(context, linesView(context, game, roster));
    });
  };

/** Ids an older message still carries (lineup, move, scratch-pick, update) open the lines or send them. */
export const lineHandlers = (
  noLines: NoLines,
): Record<string, TeamHandler> => ({
  lineup: openLines(noLines),
  move: openLines(noLines),
  "move-to": openLines(noLines),
  "scratch-pick": openLines(noLines),
  publish: send(false)(noLines),
  update: send(false)(noLines),
  "publish-anyway": send(true)(noLines),
  swap: (context) => {
    const checked = allowed(context, context.target.subject);
    if ("error" in checked) return checked.error;
    const { game } = checked;
    const roster = readRoster(context.core.storage.sql, game.id);
    if (
      !roster ||
      roster.revision !== argOf(context) ||
      !isOpen(game, nowSeconds())
    )
      return openLines(noLines)(context);
    return swapForm(context, game, roster);
  },
  "swap-submit": swapped(noLines),
  scratch: scratched(noLines),
  sit: sat(noLines),
  rebuild: askRebuild(noLines),
  "rebuild-confirm": rebuilt(noLines),
  approve: openApprove(noLines),
  "approve-submit": submitApprove(noLines),
});
