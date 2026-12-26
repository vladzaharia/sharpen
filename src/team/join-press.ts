/** The presses on asking to join: the answer on a request's message, and the asker's own. */
import { InputError } from "../errors";
import { rankRoles } from "./card";
import type { TeamHandler } from "./discord-controls";
import { gameWho } from "./games";
import { joinDiscord } from "./join-discord";
import { joinMessage } from "./join-post";
import { answerJoin } from "./join-requests";

export const joinPress: TeamHandler = (context) => {
  const { core, actor, access, target } = context;
  const { action, subject } = target;
  if (action === "ask" || action === "pick" || action === "takeback")
    return joinDiscord(context);
  if (action !== "accept" && action !== "decline")
    throw new InputError("This control is no longer available.");
  const sql = core.storage.sql;
  answerJoin(
    core,
    gameWho(sql, rankRoles(core), access, actor),
    { id: subject, accept: action === "accept" },
    Math.floor(Date.now() / 1000),
  );
  return { type: 7, data: joinMessage(core, subject) };
};
