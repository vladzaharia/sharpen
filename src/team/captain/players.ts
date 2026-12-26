import {
  captainWords,
  PLAYER_ADD,
  playerRemoved,
  PLAYERS_WORDS as words,
} from "../../copy";
import { dayLabel } from "../../core/game-clock";
import { runMutation } from "../../core/ledger";
import { forget, heldAs, hold, remember } from "../../discord/held";
import {
  cut,
  F,
  fact,
  form,
  name,
  pick,
  press,
  row,
  text,
  view,
} from "../../discord/parts";
import { refused } from "../../discord/refusals";
import { under } from "../../discord/views/private";
import { escapeMarkdown } from "../../discord-layout";
import { modalValue } from "../../discord-ui";
import { InputError } from "../../errors";
import { namesOf, numbersOf } from "../../people/facts";
import type { TeamContext, TeamHandler } from "../discord";
import { suspendedAmong } from "../eligibility";
import { peopleAction } from "../gameday-bench";
import { teamMembership } from "../league/matching";
import { removable } from "../manual-player";
import { personOf, playerKind, skaterPositions } from "../positions";
import { allowedTeam } from "./games";
import { allowed, gid, nowSeconds, picked, show, whoOf } from "./part";

/**
 * The team's players in Discord, for its Captains and Alternates. Every write is Rally's (`peopleAction`), and
 * what it refuses is what is said here.
 */

const PAGE = 25;
const sqlOf = (context: TeamContext) => context.core.storage.sql;

/** What the people of one team are, as the list says them. */
function roster(context: TeamContext, teamId: string, gameId: string) {
  const sql = sqlOf(context);
  const ids = teamMembership(sql, teamId).map((m) => m.personId);
  const names = namesOf(sql, ids);
  const numbers = numbersOf(sql, ids, teamId);
  const out = suspendedAmong(sql, gameId, ids);
  return ids.map((id) => ({
    id,
    name: names.get(id) ?? "Player",
    number: numbers.get(id) ?? "",
    suspended: out.has(id),
  }));
}

const plays = (context: TeamContext, teamId: string, personId: string) => {
  const sql = sqlOf(context);
  if (playerKind(sql, personId, teamId) === "goalie") return words.goalie;
  const [first] = skaterPositions(sql, personId, teamId);
  return first === "D" ? words.defense : first ? words.forward : "";
};

/** The whole team, 25 to a list. `added` is the player just added: first, and marked. */
function playersView(
  context: TeamContext,
  teamId: string,
  gameId: string,
  given: { done?: string; added?: string; from?: number } = {},
) {
  const all = roster(context, teamId, gameId).sort(
    (a, b) =>
      Number(b.id === given.added) - Number(a.id === given.added) ||
      a.name.localeCompare(b.name),
  );
  const from = given.from && given.from < all.length ? given.from : 0;
  const rest = all.length - PAGE;
  const next = from + PAGE < all.length ? from + PAGE : 0;
  const addButton = press(
    "addplayer",
    `tm:game:${teamId}:player-add:${gameId}`,
  );
  return view({
    done: given.done,
    body: [
      text(`### ${words.onTeam(all.length)}`),
      ...(all.length
        ? [
            pick(
              `tm:game:${teamId}:player-pick:${gameId}`,
              words.pick,
              all.slice(from, from + PAGE).map((one) => ({
                label: cut(one.name, 100),
                value: one.id,
                note:
                  [
                    one.number,
                    plays(context, teamId, one.id),
                    one.suspended ? words.suspended : "",
                    one.id === given.added ? words.new : "",
                  ]
                    .filter(Boolean)
                    .join(", ") || undefined,
              })),
            ),
          ]
        : []),
      ...(rest > 0 ? [text(captainWords.namesFit(PAGE))] : []),
      row(
        rest > 0
          ? [
              addButton,
              press("more", `tm:game:${teamId}:players:${gameId}.${next}`, {
                label: next
                  ? captainWords.otherNames(Math.min(PAGE, all.length - next))
                  : captainWords.firstNames(PAGE),
              }),
            ]
          : [addButton],
      ),
    ],
    ways: under(context, "everything"),
  });
}

const everyone = (teamId: string, gameId: string) =>
  press("person", `tm:game:${teamId}:players:${gameId}.0`, {
    label: words.all,
  });

/** One player: who they are and, for one added by hand, the way off the team. */
function oneView(
  context: TeamContext,
  teamId: string,
  gameId: string,
  personId: string,
) {
  const one = roster(context, teamId, gameId).find((p) => p.id === personId);
  if (!one) return playersView(context, teamId, gameId);
  const facts = [
    one.number,
    plays(context, teamId, one.id),
    one.suspended ? words.suspended : "",
  ]
    .filter(Boolean)
    .join(", ");
  return view({
    body: [
      text(`### ${name(one.name)}${facts ? `\n${facts}` : ""}`),
      row(
        gameId && removable(sqlOf(context), teamId, personId)
          ? [
              press("removeit", gid(gameId, `player-remove:${personId}`), {
                label: words.takeOff,
                look: "plain",
              }),
              everyone(teamId, gameId),
            ]
          : [everyone(teamId, gameId)],
      ),
    ],
    ways: under(context, "everything"),
  });
}

/** Rally's own add form asks the same: a name, a number, where they play. */
function addForm(
  teamId: string,
  gameId: string,
  typed: Record<string, string> = {},
) {
  return form(`tm:game:${teamId}:player-add-submit:${gameId}`, PLAYER_ADD, [
    F.write("name", words.name, { must: true, max: 60, value: typed.name }),
    F.write("jersey", words.number, { max: 2, value: typed.jersey }),
    F.choose(
      "pos",
      words.plays,
      words.positions.map(([value, label]) => ({
        value,
        label,
        on: value === (typed.pos ?? "C"),
      })),
    ),
  ]);
}

const submitId = (teamId: string, gameId: string) =>
  `tm:game:${teamId}:player-add-submit:${gameId}`;

/** The add form, remembered so a refusal can open it again with what was typed. */
const openAdd: TeamHandler = (context) => {
  const { core, actor, target } = context;
  const checked = allowedTeam(context, target.subject);
  if ("error" in checked) return checked.error;
  const opened = addForm(target.subject, target.arg ?? "");
  remember(core.storage.sql, actor.id, opened.data, Date.now());
  return opened;
};

const read = (context: TeamContext, id: string) => {
  const field = modalValue(context.i, id);
  return field && String(field.values?.[0] ?? field.value ?? "").trim();
};

/** Rally's write, once per interaction. What it refuses keeps what was typed. */
const add =
  (confirm: boolean): TeamHandler =>
  (context) => {
    const { core, i, actor, target } = context;
    const teamId = target.subject;
    const gameId = target.arg ?? "";
    const sql = core.storage.sql;
    return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
      const checked = allowedTeam(context, teamId);
      if ("error" in checked) return checked.error;
      const formId = submitId(teamId, gameId);
      const now = Date.now();
      const kept =
        i.type === 5
          ? hold(sql, actor.id, i, now)
          : heldAs(sql, actor.id, formId, now)?.reopen;
      const held = heldAs(sql, actor.id, formId, now)?.values;
      const typed = (id: string) =>
        i.type === 5 ? read(context, id) : held?.[id]?.toString();
      // Add anyway, pressed after what was typed is gone: the form opens fresh.
      if (typed("name") === undefined) return openAdd(context);
      const who = whoOf(context);
      const goalie = typed("pos") === "G";
      try {
        const result = peopleAction(
          sql,
          {
            discordId: actor.id,
            rank: who.rank,
            manager: false,
            personId: personOf(sql, actor.id) ?? "",
          },
          nowSeconds(),
          {
            action: "player-add",
            team: teamId,
            name: typed("name"),
            jersey: typed("jersey"),
            kind: goalie ? "goalie" : "skater",
            position: goalie ? undefined : typed("pos"),
            confirm,
          },
        );
        forget(sql, actor.id, formId);
        const added = ("current" in result ? result.current : {}) as {
          personId: string;
          name: string;
          jersey: string;
        };
        return show(
          context,
          playersView(context, teamId, gameId, {
            added: added.personId,
            done: words.added(name(added.name), added.jersey),
          }),
        );
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
        const again = `tm:game:${teamId}:player-add-next:${gameId}`;
        return show(
          context,
          refused(escapeMarkdown(error.message), [
            row(
              error.field === "force"
                ? [
                    press("reopen", kept ?? again),
                    press(
                      "reopen",
                      `tm:game:${teamId}:player-add-anyway:${gameId}`,
                      { label: words.addAnyway },
                    ),
                  ]
                : [press("reopen", kept ?? again)],
            ),
          ]),
        );
      }
    });
  };

/** The team's list, or the rest of it: `players:<gameId>.<from>`. */
const list: TeamHandler = (context) => {
  const teamId = context.target.subject;
  const checked = allowedTeam(context, teamId);
  if ("error" in checked) return checked.error;
  const [gameId = "", from] = (context.target.arg ?? "").split(".");
  return show(
    context,
    playersView(context, teamId, gameId, { from: Number(from) || 0 }),
  );
};

const pickOne: TeamHandler = (context) => {
  const teamId = context.target.subject;
  const checked = allowedTeam(context, teamId);
  if ("error" in checked) return checked.error;
  return show(
    context,
    oneView(context, teamId, context.target.arg ?? "", picked(context)),
  );
};

/** The next game the player said In for: its spot opens when they go. */
const nextIn = (context: TeamContext, teamId: string, personId: string) =>
  sqlOf(context)
    .exec<{ starts_at: number; time_zone: string }>(
      `SELECT games.starts_at, games.time_zone FROM availability JOIN games ON games.id = availability.game_id
       WHERE availability.person_id = ? AND availability.status = 'in' AND games.team_id = ?
         AND games.status = 'scheduled' AND games.starts_at > ? ORDER BY games.starts_at LIMIT 1`,
      personId,
      teamId,
      nowSeconds(),
    )
    .toArray()[0];

/** How many of the team's games they were at, which removal keeps. */
const played = (context: TeamContext, teamId: string, personId: string) =>
  sqlOf(context)
    .exec<{ n: number }>(
      `SELECT COUNT(*) AS n FROM attendance JOIN games ON games.id = attendance.game_id
       WHERE attendance.person_id = ? AND games.team_id = ? AND attendance.status IN ('here','late')`,
      personId,
      teamId,
    )
    .one().n;

const askRemove: TeamHandler = (context) => {
  const gameId = context.target.subject;
  const checked = allowed(context, gameId);
  if ("error" in checked) return checked.error;
  const teamId = checked.game.team_id;
  const personId = context.target.arg ?? "";
  const one = roster(context, teamId, gameId).find((p) => p.id === personId);
  if (!one || !removable(sqlOf(context), teamId, personId))
    return show(context, oneView(context, teamId, gameId, personId));
  const next = nextIn(context, teamId, personId);
  return show(
    context,
    view({
      body: [
        text(
          `### ${words.askOff(name(one.name), played(context, teamId, personId))}${next ? `\n${fact("answer_in", "", words.spotOpens(dayLabel(next.starts_at, nowSeconds(), next.time_zone)))}` : ""}`,
        ),
        row([
          press("removeit", gid(gameId, `player-remove-yes:${personId}`), {
            label: words.takeOff,
            look: "danger",
          }),
          press("keepit", `tm:game:${teamId}:players:${gameId}.0`, {
            label: words.keep(cut(one.name, 60)),
          }),
        ]),
      ],
      ways: under(context, "everything"),
    }),
  );
};

const confirmRemove: TeamHandler = (context) => {
  const { core, i, actor, target } = context;
  const gameId = target.subject;
  const sql = core.storage.sql;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const checked = allowed(context, gameId);
    if ("error" in checked) return checked.error;
    const teamId = checked.game.team_id;
    const personId = target.arg ?? "";
    const gone = namesOf(sql, [personId]).get(personId) ?? "Player";
    try {
      peopleAction(
        sql,
        {
          discordId: actor.id,
          rank: whoOf(context).rank,
          manager: false,
          personId: personOf(sql, actor.id) ?? "",
        },
        nowSeconds(),
        { action: "player-remove", team: teamId, personId },
      );
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      return show(
        context,
        refused(escapeMarkdown(error.message), [
          row([everyone(teamId, gameId)]),
        ]),
      );
    }
    return show(
      context,
      playersView(context, teamId, gameId, {
        done: playerRemoved(name(gone)),
      }),
    );
  });
};

/** The team's next game, else its last: the list's ids carry one, and taking somebody off needs it. */
const gameOf = (context: TeamContext, teamId: string) =>
  sqlOf(context)
    .exec<{ id: string }>(
      "SELECT id FROM games WHERE team_id = ? ORDER BY starts_at < ?, ABS(starts_at - ?) LIMIT 1",
      teamId,
      nowSeconds(),
      nowSeconds(),
    )
    .toArray()[0]?.id ?? "";

/** Players, from Everything: the list at once for one team, the teams first for more. */
export function playersOf(
  context: TeamContext,
  teams: { id: string; name: string }[],
) {
  const [only, ...more] = teams;
  if (only && !more.length)
    return list({
      ...context,
      target: {
        ...context.target,
        subject: only.id,
        arg: `${gameOf(context, only.id)}.0`,
      },
    });
  return show(
    context,
    view({
      body: [
        text("### Players"),
        row(
          teams
            .slice(0, 4)
            .map((team) =>
              press(
                "open",
                `tm:game:${team.id}:players:${gameOf(context, team.id)}.0`,
                { label: team.name, look: "plain" },
              ),
            ) as unknown as Parameters<typeof row>[0],
        ),
      ],
      ways: under(context, "everything"),
    }),
  );
}

/** `player-add…`, `players` and `player-pick` name the team; the two removals name a game. */
export const PLAYER_HANDLERS: Partial<Record<string, TeamHandler>> = {
  "player-add": openAdd,
  "player-add-next": openAdd,
  "player-add-submit": add(false),
  "player-add-anyway": add(true),
  "player-remove": askRemove,
  "player-remove-yes": confirmRemove,
  players: list,
  "player-pick": pickOne,
};
