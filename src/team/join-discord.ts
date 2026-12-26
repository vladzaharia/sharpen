/**
 * Asking to join a team from Discord: the button, its presses and the answer as a direct
 * message. `askToJoin`, `takeBack` and `answerJoin` are the only rules.
 */
import { JOIN_ASK_REFUSAL } from "../copy";
import type { Core } from "../core/module";
import {
  type Button,
  name,
  only,
  pick,
  press,
  sentence,
  ticket,
} from "../discord/parts";
import { whenAndWear } from "../discord/views/next";
import { answerTo } from "../discord/views/private";
import { forServer, webUrl } from "../discord-layout";
import { InputError } from "../errors";
import { nameOf, numberOf } from "../people/facts";
import { yoursPicture } from "../pictures/game";
import type { Message } from "../protocol";
import { type CardGame, GAME_SQL } from "./card";
import type { TeamContext } from "./discord-controls";
import { dmId } from "./dm-messages";
import {
  askToJoin,
  joinAnswerPrefix,
  joinedSince,
  joinView,
  settleJoins,
  takeBack,
} from "./join-requests";
import { personOf } from "./positions";

const ID = (subject: string, action: string) => `tm:join:${subject}:${action}`;

/** "The Ice Owls’", as the possessive is written here. */
const teamsOwn = (team: string) =>
  `${name(team)}${team.endsWith("s") ? "’" : "’s"}`;

const asked = (team: string, id: string) => ({
  say: `The ${teamsOwn(team)} Captains are asked`,
  button: press("takeback", ID(id, "takeback")),
});

const read = (core: Core, discordId: string) => {
  const sql = core.storage.sql;
  const now = Math.floor(Date.now() / 1000);
  settleJoins(sql, now);
  return joinView(sql, personOf(sql, discordId) ?? "", now);
};

/**
 * What stands for somebody on no team: the open request with Take back, or Ask to join where a
 * team can be asked, or nothing. `teamId` narrows it to the team a refusal named.
 */
export function joinOffer(
  core: Core,
  discordId: string,
  teamId?: string,
): { say?: string; button?: Button } {
  const view = read(core, discordId);
  const open = view.request?.state === "asked" ? view.request : undefined;
  const team = open && view.teams.find((one) => one.id === open.team);
  if (open && team && (!teamId || teamId === open.team))
    return asked(team.name, open.id);
  const may = view.teams.some(
    (one) => one.canAsk && (!teamId || one.id === teamId),
  );
  return may ? { button: press("teammates", ID(teamId ?? "-", "ask")) } : {};
}

/** The same under an empty view. Nothing in a direct message, where their roles are not known. */
export const joinUnder = (context: TeamContext, teamId?: string) =>
  context.dm ? {} : joinOffer(context.core, context.actor.id, teamId);

const shown = (context: TeamContext, message: Message) =>
  answerTo(context, only(message));

/** Ask to join, the team picked from the list, and Take back. */
export function joinDiscord(context: TeamContext) {
  const { core, actor, i, target } = context;
  const sql = core.storage.sql;
  const now = Math.floor(Date.now() / 1000);
  const personId = personOf(sql, actor.id) ?? "";
  const { action, subject } = target;
  if (action === "takeback") {
    takeBack(sql, personId, subject, now);
    const { button } = joinOffer(core, actor.id);
    return shown(
      context,
      sentence({
        say: "Your request is taken back",
        buttons: button && [button],
      }),
    );
  }
  let teamId = action === "pick" ? i.data?.values?.[0] : subject;
  if (action === "ask" && subject === "-") {
    const view = read(core, actor.id);
    if (view.request?.state === "asked") {
      const { say, button } = joinOffer(core, actor.id);
      if (say)
        return shown(context, sentence({ say, buttons: button && [button] }));
    }
    const sole = view.teams.length === 1 ? view.teams[0] : undefined;
    if (!sole) {
      const may = view.teams.filter((one) => one.canAsk);
      if (!may.length) throw new InputError(JOIN_ASK_REFUSAL);
      return shown(
        context,
        sentence({
          say: "Ask to join",
          select: pick(
            ID("-", "pick"),
            "Team",
            may.map((one) => ({ label: one.name, value: one.id })),
          ),
          ...(may.length > 25 && {
            buttons: [press("websearch", webUrl("/apps/player", i.guild_id))],
          }),
        }),
      );
    }
    teamId = sole.id;
  }
  askToJoin(sql, personId, actor.roles, teamId, now);
  const { say = "", button } = joinOffer(core, actor.id, teamId);
  return shown(context, sentence({ say, buttons: button && [button] }));
}

const nextOf = (core: Core, teamId: string) =>
  core.storage.sql
    .exec<CardGame>(
      `${GAME_SQL} WHERE games.team_id = ? AND games.status = 'scheduled' AND games.archived_at IS NULL AND games.starts_at > ? ORDER BY games.starts_at, games.id LIMIT 1`,
      teamId,
      Math.floor(Date.now() / 1000),
    )
    .toArray()[0];

/** The answer as the asker reads it: yes or no, never who gave it or why. */
function answerMessage(
  core: Core,
  team: { id: string; name: string },
  personId: string,
  yes: boolean,
): Message {
  const sql = core.storage.sql;
  const guildId = core.storage.kv.get<string>("guild-id") ?? "";
  if (!yes)
    return sentence({
      say: `${name(team.name)}: your request was not accepted`,
      buttons: [press("opensharpen", webUrl("/apps/player"))],
    });
  const first = nameOf(sql, personId).split(" ")[0] ?? "";
  const say = `${name(team.name)}: welcome, ${name(first)}`;
  const game = nextOf(core, team.id);
  if (!game)
    return sentence({
      say,
      buttons: [press("calendar", webUrl("/apps/player"))],
    });
  return ticket({
    face: yoursPicture(core, game, {
      who: nameOf(sql, personId),
      number: numberOf(sql, personId, team.id) || undefined,
      word: "Welcome",
    }),
    say,
    facts: [
      game.kind !== "practice" && `vs ${name(game.opponent)}`,
      ...whenAndWear(game),
    ],
    buttons: [
      press("in", dmId(guildId, game.id, "in")),
      press("maybe", dmId(guildId, game.id, "maybe")),
      press("out", dmId(guildId, game.id, "out")),
    ],
  });
}

/**
 * Looked at again before it is sent: an account that left or is gone, a block since, a team that
 * is over, or a welcome to a team they are no longer on, sends nothing.
 */
export function joinAnswerReady(core: Core, noticeId: string): "send" | "drop" {
  const id = noticeId.slice(joinAnswerPrefix.length);
  const found = joinedSince(core, id);
  if (!found) return "drop";
  core.storage.sql.exec(
    "UPDATE notices SET message = ? WHERE id = ?",
    JSON.stringify(
      forServer(core.storage, () =>
        answerMessage(core, found.team, found.personId, found.yes),
      ),
    ),
    noticeId,
  );
  return "send";
}
