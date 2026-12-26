/** After a game: its score, who was there and the MVP. The same calls as Rally. */

import { SCORE_WORDS } from "../../copy";
import { gameDateTime, weekdayOf } from "../../core/game-clock";
import { runMutation } from "../../core/ledger";
import type { Core } from "../../core/module";
import { forget, heldAs, hold, remember } from "../../discord/held";
import {
  type Buttons,
  F,
  fact,
  form,
  press,
  row,
  text,
} from "../../discord/parts";
import { refused } from "../../discord/refusals";
import { escapeMarkdown, webUrl } from "../../discord-layout";
import { modalValue } from "../../discord-ui";
import { componentEmoji, jerseyChoiceEmoji } from "../../emojis";
import { InputError } from "../../errors";
import { numberOf } from "../../people/facts";
import type { Message } from "../../protocol";
import type { CardGame } from "../card";
import type { TeamContext, TeamHandler } from "../discord";
import { refusalRows } from "../dm";
import {
  applyGamedayOp,
  type GamedayCaller,
  GamedayRefusal,
  gamePeople,
  lineupPeople,
  mvpCandidates,
} from "../gameday";
import { personOf } from "../positions";
import {
  enterResult,
  mayEnterResult,
  resultGame,
  type Sheet,
  scoreWords,
  storedSheet,
} from "../result";
import {
  allowed,
  allowedWriter,
  findCardGame,
  gid,
  namesIn,
  nowSeconds,
  partView,
  picked,
  show,
} from "./part";

type Seat = { discordId: string; rank: GamedayCaller["rank"] };
type Allowed = { game: CardGame; caller: Seat } | { error: object };

/** A Captain or Alternate of the game's team; a manager without a rank is sent to the dashboard. */
export function own(context: TeamContext, gameId: string): Allowed {
  const checked = allowed(context, gameId);
  if (!("error" in checked))
    return {
      game: checked.game,
      caller: { discordId: context.actor.id, rank: checked.seat.who.rank },
    };
  const writer = allowedWriter(context, gameId);
  if ("error" in writer) return { error: checked.error };
  return {
    error: show(
      context,
      refused(SCORE_WORDS.seatOnly, [
        row([press("dashboard", webUrl(`/teams/${writer.game.team_id}`))]),
      ]),
    ),
  };
}

const weekday = (game: CardGame) =>
  weekdayOf(gameDateTime(game.starts_at, game.time_zone));

/* ---- the score */
type How = "REG" | "OT" | "SO";
const HOW: readonly [How, string][] = [
  ["REG", "Regulation"],
  ["OT", "Overtime"],
  ["SO", "Shootout"],
];

/** The score as a form saw it, in a custom id. */
const scoreKey = (sql: SqlStorage, gameId: string) => {
  const g = resultGame(sql, gameId);
  return g && g.goals_for !== null && g.goals_against !== null
    ? `${g.goals_for}.${g.goals_against}.${(g.decided_in ?? "REG").toLowerCase()}`
    : "-";
};

/** The score form, sent to `id`; `typed` is what a Captain had written when the score changed under them. */
export function scoreForm(
  sql: SqlStorage,
  id: string,
  game: CardGame,
  typed = "",
) {
  // A custom id takes no capitals.
  const [ours = "", theirs = "", how = "reg"] = typed.split(".");
  return form(`${id}:${scoreKey(sql, game.id)}`, SCORE_WORDS.enter, [
    F.write("goalsFor", game.team_name.slice(0, 45), {
      must: true,
      max: 2,
      hint: "4",
      value: ours,
    }),
    F.write("goalsAgainst", (game.opponent || "Opponent").slice(0, 45), {
      must: true,
      max: 2,
      hint: "2",
      value: theirs,
    }),
    F.choose(
      "decidedIn",
      "Ended in",
      HOW.map(([value, label]) => ({
        value,
        label,
        on: value.toLowerCase() === how,
      })),
    ),
  ]);
}

/** Opens the form and keeps it, so that a refusal can open it again with what was typed. */
export function openScoreForm(
  context: TeamContext,
  game: CardGame,
  id: string,
) {
  const { sql } = context.core.storage;
  const opened = scoreForm(sql, id, game, context.target.arg ?? "");
  remember(sql, context.actor.id, opened.data, Date.now());
  return opened;
}

const sent = (context: TeamContext, id: string) => {
  const field = modalValue(context.i, id);
  return String(field?.values?.[0] ?? field?.value ?? "").trim();
};

/**
 * Saves what a score form sent. `open` is the press that opens the form again. A score that changed while the form
 * was open is told and not overwritten; the league's score is never replaced.
 */
export function saveScore(
  context: TeamContext,
  game: CardGame,
  caller: Seat,
  open: string,
): { done: string } | { refusal: Message } {
  const { sql } = context.core.storage;
  const { actor, i } = context;
  const seen = context.target.arg;
  const formId = i.data?.custom_id ?? "";
  const ours = sent(context, "goalsFor");
  const theirs = sent(context, "goalsAgainst");
  const how = sent(context, "decidedIn") || "REG";
  const digits = /^\d{1,2}$/.test(ours) && /^\d{1,2}$/.test(theirs);
  const no = (words: string, to?: string, note?: string) => ({
    refusal: refused(
      words,
      to
        ? [row([press("reopen", to)])]
        : refusalRows(formId.startsWith("tm:dm:")),
      note,
    ),
  });
  const current = resultGame(sql, game.id);
  if (current?.result_source === "league")
    return no(
      SCORE_WORDS.league(`${current.goals_for}–${current.goals_against}`),
    );
  const now = scoreKey(sql, game.id);
  const same =
    now.startsWith(`${Number(ours)}.${Number(theirs)}.`) &&
    (Number(ours) === Number(theirs) || now.endsWith(`.${how.toLowerCase()}`));
  if (seen && digits && now !== seen && now !== "-" && !same) {
    const entered = sql
      .exec<{ by: string | null }>(
        "SELECT result_by AS by FROM games WHERE id = ?",
        game.id,
      )
      .toArray()[0]?.by;
    const by = personOf(sql, entered ?? "");
    const { written } = namesIn(sql, game.team_id);
    return no(
      SCORE_WORDS.entered(
        by ? written(by) : "Somebody",
        `${current?.goals_for}–${current?.goals_against}`,
      ),
      `${open}:${ours}.${theirs}.${how.toLowerCase()}`,
      SCORE_WORDS.kept(`${ours}–${theirs}`),
    );
  }
  try {
    enterResult(sql, caller, nowSeconds(), {
      gameId: game.id,
      goalsFor: ours,
      goalsAgainst: theirs,
      decidedIn: how,
    });
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    const held =
      hold(sql, actor.id, i, Date.now()) ??
      heldAs(sql, actor.id, formId, Date.now())?.reopen;
    return no(
      escapeMarkdown(error.message),
      held ?? open,
      SCORE_WORDS.kept(
        escapeMarkdown(`${ours.slice(0, 2)}–${theirs.slice(0, 2)}`),
      ),
    );
  }
  forget(sql, actor.id, formId);
  return { done: SCORE_WORDS.saved(`${Number(ours)}–${Number(theirs)}`) };
}

/* ---- the MVP */
type Line = Sheet["players"] extends Map<string, infer Player> ? Player : never;

/** What the sheet says beside a name in the MVP list; nothing where it says nothing. */
const tallyOf = (line: Line | undefined) => {
  if (!line) return "";
  if (line.goalie && line.saves !== null && line.goalsAgainst !== null)
    return `${line.saves} of ${line.saves + line.goalsAgainst} saved`;
  return [
    line.goals ? `${line.goals} ${line.goals === 1 ? "goal" : "goals"}` : "",
    line.assists
      ? `${line.assists} ${line.assists === 1 ? "assist" : "assists"}`
      : "",
  ]
    .filter(Boolean)
    .join(", ");
};

export const mvpRow = (core: Core, gameId: string) =>
  core.storage.sql
    .exec<{ person_id: string | null; version: number }>(
      "SELECT person_id, version FROM game_awards WHERE game_id = ? AND award = 'mvp'",
      gameId,
    )
    .toArray()[0];

/** Who can be MVP: the goalie first, then by goals and assists, each with their sweater. */
export function mvpOptions(core: Core, game: CardGame, room = 25) {
  const { sql } = core.storage;
  const stored = resultGame(sql, game.id);
  const lines = new Map(
    [...((stored && storedSheet(sql, stored))?.players.values() ?? [])].flatMap(
      (line) => (line.personId ? [[line.personId, line] as const] : []),
    ),
  );
  const chosen = mvpRow(core, game.id)?.person_id;
  const { plain } = namesIn(sql, game.team_id);
  const ids = mvpCandidates(sql, game.id);
  // The one chosen stays in the list, whatever has been marked since.
  if (chosen && !ids.slice(0, room).includes(chosen))
    ids.splice(room - 1, 1, chosen);
  const rank = (id: string) => {
    const line = lines.get(id);
    return line?.goalie
      ? -1000
      : -((line?.goals ?? 0) * 2 + (line?.assists ?? 0));
  };
  return ids
    .slice(0, room)
    .sort((a, b) => rank(a) - rank(b))
    .map((id) => {
      const line = lines.get(id);
      const note = tallyOf(line);
      const emoji = line?.goalie
        ? componentEmoji("pos_g")
        : jerseyChoiceEmoji(numberOf(sql, id, game.team_id));
      return {
        label: plain(id),
        value: id,
        ...(note && { description: note }),
        ...(emoji && { emoji }),
        default: id === chosen,
      };
    });
}

/* ---- the part */
const marksOf = (sql: SqlStorage, gameId: string) =>
  new Map(
    sql
      .exec<{ person_id: string; status: string; version: number }>(
        "SELECT person_id, status, version FROM attendance WHERE game_id = ? AND status IS NOT NULL",
        gameId,
      )
      .toArray()
      .map((one) => [one.person_id, one]),
  );

/** The part "After the game": what is still to be said about it, and what is in. */
export function afterView(
  context: TeamContext,
  game: CardGame,
  {
    done,
    mark,
    choose,
  }: { done?: string; mark?: "denied"; choose?: boolean } = {},
): Message {
  const { core } = context;
  const { sql } = core.storage;
  const now = nowSeconds();
  const started = game.starts_at <= now && game.status !== "cancelled";
  const caller = own(context, game.id);
  const stored = resultGame(sql, game.id);
  const score = stored && scoreWords(stored);
  const marks = marksOf(sql, game.id);
  const here = [...marks.values()].filter(
    (one) => one.status === "here" || one.status === "late",
  ).length;
  const confirmed = !!sql
    .exec<{ at: number | null }>(
      "SELECT roll_call_confirmed_at AS at FROM games WHERE id = ?",
      game.id,
    )
    .toArray()[0]?.at;
  const lineup = started ? lineupPeople(sql, game.id).length : 0;
  const award = mvpRow(core, game.id);
  const { written } = namesIn(sql, game.team_id);
  const day = weekday(game);
  const head = !started
    ? SCORE_WORDS.notStarted
    : confirmed
      ? SCORE_WORDS.were(here, day)
      : lineup
        ? SCORE_WORDS.wereAll(lineup, day)
        : SCORE_WORDS.who(day);
  const facts = [
    score
      ? fact(
          "game_final",
          "Score",
          `${score.text}, ${score.unofficial ? SCORE_WORDS.unofficial : SCORE_WORDS.fromLeague}`,
        )
      : fact("game_final", "Score", SCORE_WORDS.noScore),
    fact(
      "mvp",
      "MVP",
      award?.person_id ? written(award.person_id) : SCORE_WORDS.noMvp,
    ),
  ];
  // A chosen one leaves room for taking it back.
  const options = started
    ? mvpOptions(core, game, award?.person_id ? 24 : 25)
    : [];
  const listed = options.length && (choose || !award?.person_id);
  const ways = [
    ...("caller" in caller && mayEnterResult(sql, caller.caller, now, game.id)
      ? [
          press("score", gid(game.id, "result"), {
            label: score ? SCORE_WORDS.change : SCORE_WORDS.enter,
            look: score ? "plain" : "main",
          }),
        ]
      : []),
    ...(award?.person_id && !listed
      ? [press("fixmvp", gid(game.id, "fixmvp"))]
      : []),
    ...(started && confirmed
      ? [
          press("missing", gid(game.id, "missing"), {
            label: SCORE_WORDS.fixRoll,
          }),
        ]
      : []),
  ];
  return partView(context, game, "after", {
    done,
    mark,
    body: [
      text(`### ${head}`),
      ...(started && !confirmed
        ? [
            row([
              press(
                "allthere",
                gid(game.id, lineup ? "all-showed" : "confirm-roll"),
                {
                  label: lineup
                    ? SCORE_WORDS.allThere(lineup)
                    : SCORE_WORDS.confirm,
                },
              ),
              press("missing", gid(game.id, "missing")),
            ] as unknown as Buttons),
          ]
        : []),
      text(facts.join("\n")),
      ...(listed
        ? [
            {
              type: 1 as const,
              components: [
                {
                  type: 3 as const,
                  custom_id: gid(game.id, `mvp:${award ? award.version : "-"}`),
                  placeholder: SCORE_WORDS.pickMvp,
                  options: award?.person_id
                    ? [...options, { label: SCORE_WORDS.noMvp, value: "none" }]
                    : options,
                },
              ],
            },
          ]
        : []),
      row([
        ...ways,
        press("tell", gid(game.id, "words"), { look: "plain" }),
      ] as unknown as Buttons),
    ],
  });
}

/* ---- who was there */
/** "Somebody was missing": who did not come, and who came without being in. */
function missingForm(context: TeamContext, game: CardGame) {
  const { sql } = context.core.storage;
  const { plain } = namesIn(sql, game.team_id);
  const marks = marksOf(sql, game.id);
  const lineup = lineupPeople(sql, game.id);
  const off = (id: string) =>
    ["no_show", "excused"].includes(marks.get(id)?.status ?? "");
  const came = lineup.slice(0, 25);
  const extra = gamePeople(sql, game)
    .filter((id) => !lineup.includes(id))
    .sort((a, b) => plain(a).localeCompare(plain(b)))
    .slice(0, 25);
  const many = (id: string, label: string, ids: string[]) =>
    F.many(
      id,
      label,
      ids.map((person) => ({
        value: person,
        label: plain(person),
        on:
          id === "gone"
            ? off(person)
            : ["here", "late"].includes(marks.get(person)?.status ?? ""),
      })),
    );
  const why = F.choose(
    "why",
    SCORE_WORDS.why,
    [
      { value: "no_show", label: "No" },
      {
        value: "excused",
        label: "Yes, excused",
        on: came.some((id) => marks.get(id)?.status === "excused"),
      },
    ],
    SCORE_WORDS.whoSees,
  );
  const id = gid(game.id, "missing-submit");
  const title = SCORE_WORDS.missing;
  if (!came.length && !extra.length) return undefined;
  if (!came.length)
    return form(id, title, [many("extra", SCORE_WORDS.extra, extra)]);
  if (!extra.length)
    return form(id, title, [many("gone", SCORE_WORDS.gone, came), why]);
  return form(id, title, [
    many("gone", SCORE_WORDS.gone, came),
    many("extra", SCORE_WORDS.extra, extra),
    why,
  ]);
}

/** One write of this part, once per interaction, with the part shown again. A refusal leaves nothing behind. */
const write =
  (
    change: (
      context: TeamContext,
      game: CardGame,
      caller: Seat,
      now: number,
    ) => string | undefined,
  ): TeamHandler =>
  (context) =>
    runMutation(
      context.core.storage,
      "mutations",
      `tm-int:${context.i.id}`,
      () => {
        const checked = own(context, context.target.subject);
        if ("error" in checked) return checked.error;
        const { game, caller } = checked;
        const fresh = () =>
          findCardGame(context.core.storage.sql, game.id) ?? game;
        try {
          const done = context.core.storage.transactionSync(() =>
            change(context, game, caller, nowSeconds()),
          );
          return show(context, afterView(context, fresh(), { done }));
        } catch (error) {
          if (!(error instanceof InputError || error instanceof GamedayRefusal))
            throw error;
          return show(
            context,
            afterView(context, fresh(), {
              done: escapeMarkdown(error.message),
              mark: "denied",
            }),
          );
        }
      },
    );

const submitMissing = write((context, game, caller, now) => {
  const { sql } = context.core.storage;
  const marks = marksOf(sql, game.id);
  const chosen = (id: string) => modalValue(context.i, id)?.values ?? [];
  const gone = chosen("gone");
  const why = sent(context, "why") === "excused" ? "excused" : "no_show";
  const extra = chosen("extra");
  const set = (personId: string, status: string) =>
    applyGamedayOp(sql, caller, now, {
      action: "attendance-mark",
      gameId: game.id,
      personId,
      status,
      expectedVersion: marks.get(personId)?.version ?? null,
    });
  for (const id of gone) set(id, why);
  for (const id of extra) set(id, "here");
  // Somebody unticked after being marked away was there after all.
  for (const id of lineupPeople(sql, game.id))
    if (
      !gone.includes(id) &&
      ["no_show", "excused"].includes(marks.get(id)?.status ?? "")
    )
      set(id, "here");
  applyGamedayOp(sql, caller, now, {
    action: "attendance-all-showed",
    gameId: game.id,
    noShow: [],
  });
  return SCORE_WORDS.rollSaved;
});

/** `tm:game:<g>:…`; `result`, `result-submit`, `all-showed`, `confirm-roll` and `mvp` keep the ids of older messages. */
export const SCORE_HANDLERS: Partial<Record<string, TeamHandler>> = {
  result: (context) => {
    const checked = own(context, context.target.subject);
    return "error" in checked
      ? checked.error
      : openScoreForm(
          context,
          checked.game,
          gid(checked.game.id, "result-submit"),
        );
  },
  "result-submit": (context) =>
    runMutation(
      context.core.storage,
      "mutations",
      `tm-int:${context.i.id}`,
      () => {
        const checked = own(context, context.target.subject);
        if ("error" in checked) return checked.error;
        const { game, caller } = checked;
        const saved = saveScore(context, game, caller, gid(game.id, "result"));
        if ("refusal" in saved) return show(context, saved.refusal);
        return show(
          context,
          afterView(
            context,
            findCardGame(context.core.storage.sql, game.id) ?? game,
            {
              done: saved.done,
            },
          ),
        );
      },
    ),
  "all-showed": write((context, game, caller, now) => {
    applyGamedayOp(context.core.storage.sql, caller, now, {
      action: "attendance-all-showed",
      gameId: game.id,
      noShow: [],
    });
    return SCORE_WORDS.rollSaved;
  }),
  "confirm-roll": write((context, game, caller, now) => {
    applyGamedayOp(context.core.storage.sql, caller, now, {
      action: "attendance-confirm",
      gameId: game.id,
    });
    return SCORE_WORDS.rollSaved;
  }),
  missing: (context) => {
    const checked = own(context, context.target.subject);
    if ("error" in checked) return checked.error;
    const opened =
      checked.game.starts_at <= nowSeconds() &&
      missingForm(context, checked.game);
    return opened || show(context, afterView(context, checked.game));
  },
  "missing-submit": submitMissing,
  fixmvp: (context) => {
    const checked = own(context, context.target.subject);
    return "error" in checked
      ? checked.error
      : show(context, afterView(context, checked.game, { choose: true }));
  },
  /** The version the list showed rides in the id, so a change made meanwhile is told, never overwritten. */
  mvp: write((context, game, caller, now) => {
    const sql = context.core.storage.sql;
    const chosen = picked(context);
    const result = applyGamedayOp(sql, caller, now, {
      action: "mvp-set",
      gameId: game.id,
      personId: !chosen || chosen === "none" ? null : chosen,
      expectedVersion:
        context.target.arg && context.target.arg !== "-"
          ? Number(context.target.arg)
          : null,
    });
    if (!("conflict" in result)) return SCORE_WORDS.mvpSaved;
    const current = result.conflict.current as { personId?: string | null };
    const by = escapeMarkdown(result.conflict.by ?? "Somebody");
    return current.personId
      ? SCORE_WORDS.mvpTaken(
          by,
          namesIn(sql, game.team_id).written(current.personId),
        )
      : SCORE_WORDS.mvpCleared(by);
  }),
};
